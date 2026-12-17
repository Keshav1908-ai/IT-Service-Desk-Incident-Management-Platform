"""SLA engine: business-calendar arithmetic, deadline calculation, pause/resume and status evaluation."""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.enums import PENDING_STATUSES, SLAStatus, TicketStatus
from app.models import BusinessCalendar, SLAPolicy, Ticket
from app.services import settings_service

MAX_DAYS = 3700  # safety bound for calendar iteration


@dataclass
class CalendarSpec:
    tz: ZoneInfo = field(default_factory=lambda: ZoneInfo("UTC"))
    mode: str = "24x7"  # "24x7" | "business"
    work_days: frozenset[int] = frozenset({0, 1, 2, 3, 4})
    start: time = time(9, 0)
    end: time = time(18, 0)
    holidays: frozenset[date] = frozenset()

    @classmethod
    def from_model(cls, cal: BusinessCalendar | None) -> "CalendarSpec":
        if cal is None:
            return cls()
        cfg = cal.configuration or {}
        return cls(
            tz=ZoneInfo(cal.timezone or "UTC"),
            mode=cfg.get("mode", "business"),
            work_days=frozenset(cfg.get("work_days", [0, 1, 2, 3, 4])),
            start=time.fromisoformat(cfg.get("start", "09:00")),
            end=time.fromisoformat(cfg.get("end", "18:00")),
            holidays=frozenset(h.holiday_date for h in cal.holidays),
        )

    def is_workday(self, d: date) -> bool:
        return d.weekday() in self.work_days and d not in self.holidays

    def window(self, d: date) -> tuple[datetime, datetime]:
        return datetime.combine(d, self.start, self.tz), datetime.combine(d, self.end, self.tz)


def add_business_seconds(start: datetime, seconds: float, cal: CalendarSpec) -> datetime:
    """Return the instant reached after consuming ``seconds`` of business time from ``start``."""
    if cal.mode == "24x7":
        return start + timedelta(seconds=seconds)
    if not cal.work_days or cal.end <= cal.start:
        raise ValueError("Business calendar has no working time configured")
    cur = start.astimezone(cal.tz)
    remaining = max(0.0, float(seconds))
    for _ in range(MAX_DAYS):
        d = cur.date()
        if cal.is_workday(d):
            ws, we = cal.window(d)
            if cur < ws:
                cur = ws
            if cur < we:
                available = (we - cur).total_seconds()
                if remaining <= available:
                    return (cur + timedelta(seconds=remaining)).astimezone(timezone.utc)
                remaining -= available
        cur = datetime.combine(d + timedelta(days=1), time(0, 0), cal.tz)
    raise ValueError("Unable to compute SLA deadline within calendar bounds")


def business_seconds_between(a: datetime, b: datetime, cal: CalendarSpec) -> float:
    """Business seconds elapsed between instants a and b (0 if b <= a)."""
    if b <= a:
        return 0.0
    if cal.mode == "24x7":
        return (b - a).total_seconds()
    la, lb = a.astimezone(cal.tz), b.astimezone(cal.tz)
    total = 0.0
    d = la.date()
    end_date = lb.date()
    steps = 0
    while d <= end_date and steps < MAX_DAYS:
        if cal.is_workday(d):
            ws, we = cal.window(d)
            s, e = max(ws, la), min(we, lb)
            if e > s:
                total += (e - s).total_seconds()
        d += timedelta(days=1)
        steps += 1
    return total


class SLAContext:
    """Caches calendars, policies and thresholds for evaluating many tickets in one request."""

    def __init__(self, db: Session):
        self.db = db
        self._calendars: dict[int, CalendarSpec] = {}
        self._settings = settings_service.get_all(db)

    @property
    def approaching_pct(self) -> int:
        return int(self._settings["sla_approaching_pct"])

    @property
    def at_risk_pct(self) -> int:
        return int(self._settings["sla_at_risk_pct"])

    @property
    def pause_statuses(self) -> set[str]:
        return set(self._settings["sla_pause_statuses"])

    def calendar(self, calendar_id: int | None) -> CalendarSpec:
        if calendar_id is None:
            return CalendarSpec()
        if calendar_id not in self._calendars:
            self._calendars[calendar_id] = CalendarSpec.from_model(self.db.get(BusinessCalendar, calendar_id))
        return self._calendars[calendar_id]

    def calendar_for(self, ticket: Ticket) -> CalendarSpec:
        policy = ticket.sla_policy
        return self.calendar(policy.business_calendar_id if policy else None)


def policy_for_priority(db: Session, priority: str) -> SLAPolicy | None:
    return db.scalars(
        select(SLAPolicy).where(SLAPolicy.priority == priority, SLAPolicy.is_active.is_(True)).order_by(SLAPolicy.id)
    ).first()


def apply_sla(db: Session, ticket: Ticket, start: datetime | None = None, ctx: SLAContext | None = None) -> None:
    """(Re)calculate SLA policy and deadlines for the ticket's current priority."""
    policy = policy_for_priority(db, ticket.priority)
    ticket.sla_policy_id = policy.id if policy else None
    ticket.sla_policy = policy
    if start is not None or ticket.sla_started_at is None:
        ticket.sla_started_at = start or ticket.created_at
    if policy is None:
        ticket.response_deadline = None
        ticket.resolution_deadline = None
        return
    cal = (ctx or SLAContext(db)).calendar(policy.business_calendar_id)
    ticket.response_deadline = add_business_seconds(ticket.sla_started_at, policy.response_time_minutes * 60, cal)
    ticket.resolution_deadline = add_business_seconds(
        ticket.sla_started_at, policy.resolution_time_minutes * 60 + (ticket.sla_paused_seconds or 0), cal
    )


def pause(ticket: Ticket, now: datetime) -> None:
    if ticket.sla_paused_at is None:
        ticket.sla_paused_at = now


def resume(db: Session, ticket: Ticket, now: datetime, ctx: SLAContext | None = None) -> int:
    """Resume a paused SLA clock, shifting the resolution deadline by the paused business time."""
    if ticket.sla_paused_at is None:
        return 0
    ctx = ctx or SLAContext(db)
    cal = ctx.calendar_for(ticket)
    paused = int(business_seconds_between(ticket.sla_paused_at, now, cal))
    ticket.sla_paused_seconds = (ticket.sla_paused_seconds or 0) + paused
    if ticket.resolution_deadline is not None and paused > 0:
        ticket.resolution_deadline = add_business_seconds(ticket.resolution_deadline, paused, cal)
    ticket.sla_paused_at = None
    return paused


def on_status_change(db: Session, ticket: Ticket, old: str, new: str, now: datetime, ctx: SLAContext | None = None) -> None:
    ctx = ctx or SLAContext(db)
    pause_statuses = ctx.pause_statuses
    if new in pause_statuses and old not in pause_statuses:
        pause(ticket, now)
    elif old in pause_statuses and new not in pause_statuses:
        resume(db, ticket, now, ctx)


def evaluate(ticket: Ticket, now: datetime, ctx: SLAContext) -> dict:
    """Compute the SLA state of a ticket at ``now``."""
    result = {
        "status": None, "percent_consumed": None, "remaining_seconds": None, "is_paused": False,
        "response_status": None, "response_remaining_seconds": None,
        "policy_name": ticket.sla_policy.name if ticket.sla_policy else None,
    }
    if ticket.resolution_deadline is None or ticket.sla_started_at is None:
        return result
    cal = ctx.calendar_for(ticket)
    deadline = ticket.resolution_deadline
    completed = ticket.status in (TicketStatus.RESOLVED.value, TicketStatus.CLOSED.value) and ticket.resolved_at

    # Response SLA
    if ticket.response_deadline is not None:
        if ticket.first_response_at is not None:
            result["response_status"] = SLAStatus.MET.value if ticket.first_response_at <= ticket.response_deadline else SLAStatus.BREACHED.value
        elif completed:
            result["response_status"] = SLAStatus.MET.value if ticket.resolved_at <= ticket.response_deadline else SLAStatus.BREACHED.value
        elif now > ticket.response_deadline:
            result["response_status"] = SLAStatus.BREACHED.value
        else:
            result["response_status"] = SLAStatus.ON_TRACK.value
            result["response_remaining_seconds"] = int(business_seconds_between(now, ticket.response_deadline, cal))

    eff_now = ticket.resolved_at if completed else (ticket.sla_paused_at or now)
    total = business_seconds_between(ticket.sla_started_at, deadline, cal) - (ticket.sla_paused_seconds or 0)
    if total <= 0:
        total = (ticket.sla_policy.resolution_time_minutes * 60) if ticket.sla_policy else 1
    elapsed = business_seconds_between(ticket.sla_started_at, eff_now, cal) - (ticket.sla_paused_seconds or 0)
    pct = max(0.0, elapsed / total * 100)
    result["percent_consumed"] = round(pct, 1)

    if eff_now <= deadline:
        result["remaining_seconds"] = int(business_seconds_between(eff_now, deadline, cal))
    else:
        result["remaining_seconds"] = -int(business_seconds_between(deadline, eff_now, cal))

    if completed:
        result["status"] = SLAStatus.MET.value if ticket.resolved_at <= deadline else SLAStatus.BREACHED.value
    elif eff_now > deadline:
        result["status"] = SLAStatus.BREACHED.value
    elif ticket.sla_paused_at is not None:
        result["status"] = SLAStatus.PAUSED.value
        result["is_paused"] = True
    elif pct >= ctx.at_risk_pct:
        result["status"] = SLAStatus.AT_RISK.value
    elif pct >= ctx.approaching_pct:
        result["status"] = SLAStatus.APPROACHING.value
    else:
        result["status"] = SLAStatus.ON_TRACK.value
    return result


def is_pending(status: str) -> bool:
    return status in {s.value for s in PENDING_STATUSES}
