"""Operational analytics computed from live database records (no hardcoded metrics)."""
from __future__ import annotations

from collections import Counter, defaultdict
from datetime import date, datetime, timedelta
from statistics import mean

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.enums import ACTIVE_STATUSES, PRIORITY_LABELS, STATUS_LABELS, Priority, RoleName, SLAStatus, TicketStatus as S
from app.core.permissions import P
from app.database.types import utcnow
from app.models import Category, Department, Role, SupportTeam, Ticket, TicketActivity, User
from app.services import access, sla_service

ACTIVE = [s.value for s in ACTIVE_STATUSES]
DONE = [S.RESOLVED.value, S.CLOSED.value]


def _minutes(a: datetime | None, b: datetime | None) -> float | None:
    if a is None or b is None:
        return None
    return max(0.0, (b - a).total_seconds() / 60)


def _avg(values: list[float]) -> float | None:
    vals = [v for v in values if v is not None]
    return round(mean(vals), 1) if vals else None


def _pct(part: int, whole: int) -> float | None:
    return round(part / whole * 100, 1) if whole else None


def _scoped(q, scope):
    return q.where(scope) if scope is not None else q


# --------------------------------------------------------------------------------------
# Core metric blocks
# --------------------------------------------------------------------------------------
def period_metrics(db: Session, start: datetime, end: datetime, scope=None) -> dict:
    created = db.execute(_scoped(select(Ticket.created_at, Ticket.first_response_at)
                                 .where(Ticket.created_at.between(start, end)), scope)).all()
    resolved = db.execute(_scoped(select(Ticket.created_at, Ticket.resolved_at, Ticket.resolution_deadline,
                                         Ticket.satisfaction_rating)
                                  .where(Ticket.resolved_at.between(start, end)), scope)).all()
    with_deadline = [r for r in resolved if r.resolution_deadline is not None]
    met = sum(1 for r in with_deadline if r.resolved_at <= r.resolution_deadline)
    ratings = [r.satisfaction_rating for r in resolved if r.satisfaction_rating]
    return {
        "created": len(created),
        "resolved": len(resolved),
        "sla_compliance": _pct(met, len(with_deadline)),
        "avg_first_response_minutes": _avg([_minutes(c.created_at, c.first_response_at) for c in created]),
        "avg_resolution_minutes": _avg([_minutes(r.created_at, r.resolved_at) for r in resolved]),
        "csat": round(mean(ratings), 2) if ratings else None,
    }


def current_counts(db: Session, scope=None) -> dict:
    rows = db.execute(_scoped(select(Ticket.status, Ticket.priority, Ticket.assigned_engineer_id), scope)
                      .where(Ticket.status.in_(ACTIVE))).all()
    by_status = Counter(r.status for r in rows)
    return {
        "active": len(rows),
        "open": by_status[S.OPEN.value] + by_status[S.REOPENED.value] + by_status[S.ACKNOWLEDGED.value],
        "in_progress": by_status[S.IN_PROGRESS.value],
        "pending": by_status[S.PENDING_REQUESTER.value] + by_status[S.PENDING_EXTERNAL.value],
        "escalated": by_status[S.ESCALATED.value],
        "critical": sum(1 for r in rows if r.priority == Priority.P1.value),
        "unassigned": sum(1 for r in rows if r.assigned_engineer_id is None),
    }


def sla_health(db: Session, scope=None, now: datetime | None = None, with_lists: bool = False, limit: int = 8) -> dict:
    now = now or utcnow()
    ctx = sla_service.SLAContext(db)
    tickets = db.scalars(_scoped(select(Ticket), scope).where(Ticket.status.in_(ACTIVE))).unique().all()
    counts = Counter()
    at_risk, breached = [], []
    for t in tickets:
        info = sla_service.evaluate(t, now, ctx)
        status = info["status"] or "none"
        counts[status] += 1
        if with_lists and status in (SLAStatus.AT_RISK.value, SLAStatus.APPROACHING.value):
            at_risk.append((t, info))
        if with_lists and status == SLAStatus.BREACHED.value:
            breached.append((t, info))
    result = {"counts": {k: counts.get(k, 0) for k in
                         ("on_track", "approaching", "at_risk", "breached", "paused", "none")},
              "total_active": len(tickets)}
    if with_lists:
        at_risk.sort(key=lambda x: x[1]["remaining_seconds"] if x[1]["remaining_seconds"] is not None else 0)
        breached.sort(key=lambda x: x[1]["remaining_seconds"] or 0)
        result["at_risk"] = [t for t, _ in at_risk[:limit]]
        result["breached"] = [t for t, _ in breached[:limit]]
    return result


def volume_series(db: Session, start: datetime, end: datetime, scope=None) -> list[dict]:
    created = db.scalars(_scoped(select(Ticket.created_at).where(Ticket.created_at.between(start, end)), scope)).all()
    resolved = db.scalars(_scoped(select(Ticket.resolved_at).where(Ticket.resolved_at.between(start, end)), scope)).all()
    days = (end.date() - start.date()).days + 1
    weekly = days > 62
    def bucket(d: datetime) -> date:
        dd = d.date()
        return dd - timedelta(days=dd.weekday()) if weekly else dd
    c, r = Counter(bucket(x) for x in created), Counter(bucket(x) for x in resolved)
    out, cur = [], bucket(start)
    while cur <= end.date():
        out.append({"date": cur.isoformat(), "created": c.get(cur, 0), "resolved": r.get(cur, 0)})
        cur += timedelta(days=7 if weekly else 1)
    return out


def distribution(db: Session, field: str, start: datetime | None, end: datetime | None, scope=None,
                 active_only: bool = False) -> list[dict]:
    q = select(getattr(Ticket, field), func.count(Ticket.id))
    if start and end and not active_only:
        q = q.where(Ticket.created_at.between(start, end))
    if active_only:
        q = q.where(Ticket.status.in_(ACTIVE))
    rows = db.execute(_scoped(q, scope).group_by(getattr(Ticket, field))).all()
    data = dict(rows)
    if field == "priority":
        return [{"key": p.value, "label": f"{p.value} {PRIORITY_LABELS[p]}", "value": data.get(p.value, 0)} for p in Priority]
    if field == "status":
        return [{"key": s.value, "label": STATUS_LABELS[s], "value": data.get(s.value, 0)} for s in S if data.get(s.value)]
    if field == "category_id":
        cats = {c.id: c for c in db.scalars(select(Category))}
        return sorted([{"key": str(k), "label": cats[k].name if k in cats else "Unknown", "color": cats[k].color if k in cats else None,
                        "value": v} for k, v in data.items()], key=lambda x: -x["value"])
    if field == "affected_department_id":
        deps = {d.id: d.name for d in db.scalars(select(Department))}
        return sorted([{"key": str(k), "label": deps.get(k, "Unspecified"), "value": v} for k, v in data.items()],
                      key=lambda x: -x["value"])
    return [{"key": str(k), "label": str(k), "value": v} for k, v in data.items()]


def sla_compliance_trend(db: Session, start: datetime, end: datetime, scope=None) -> list[dict]:
    rows = db.execute(_scoped(select(Ticket.resolved_at, Ticket.resolution_deadline, Ticket.priority)
                              .where(Ticket.resolved_at.between(start, end), Ticket.resolution_deadline.is_not(None)), scope)).all()
    days = (end.date() - start.date()).days + 1
    weekly = days > 21
    def bucket(d: datetime) -> date:
        dd = d.date()
        return dd - timedelta(days=dd.weekday()) if weekly else dd
    total, met = Counter(), Counter()
    for r in rows:
        b = bucket(r.resolved_at)
        total[b] += 1
        if r.resolved_at <= r.resolution_deadline:
            met[b] += 1
    out, cur = [], bucket(start)
    while cur <= end.date():
        out.append({"date": cur.isoformat(), "resolved": total.get(cur, 0), "met": met.get(cur, 0),
                    "compliance": _pct(met.get(cur, 0), total.get(cur, 0))})
        cur += timedelta(days=7 if weekly else 1)
    return out


def monthly_resolution(db: Session, months: int = 6, scope=None, now: datetime | None = None) -> list[dict]:
    now = now or utcnow()
    first = (now.replace(day=1, hour=0, minute=0, second=0) - timedelta(days=31 * (months - 1))).replace(day=1)
    rows = db.execute(_scoped(select(Ticket.created_at, Ticket.resolved_at).where(Ticket.resolved_at >= first), scope)).all()
    grouped: dict[str, list[float]] = defaultdict(list)
    for r in rows:
        grouped[r.resolved_at.strftime("%Y-%m")].append(_minutes(r.created_at, r.resolved_at) / 60)
    out, cur = [], first
    for _ in range(months):
        key = cur.strftime("%Y-%m")
        vals = grouped.get(key, [])
        out.append({"month": key, "label": cur.strftime("%b %Y"), "resolved": len(vals),
                    "avg_resolution_hours": round(mean(vals), 1) if vals else None})
        cur = (cur + timedelta(days=32)).replace(day=1)
    return out


def engineer_workload(db: Session, start: datetime, end: datetime, now: datetime | None = None,
                      engineer_ids: list[int] | None = None) -> list[dict]:
    now = now or utcnow()
    ctx = sla_service.SLAContext(db)
    q = select(User).join(Role).where(Role.name == RoleName.ENGINEER.value, User.is_active.is_(True))
    if engineer_ids is not None:
        q = q.where(User.id.in_(engineer_ids))
    engineers = db.scalars(q.order_by(User.full_name)).unique().all()
    ids = [e.id for e in engineers]
    active = db.scalars(select(Ticket).where(Ticket.assigned_engineer_id.in_(ids), Ticket.status.in_(ACTIVE))).unique().all() if ids else []
    resolved = db.execute(select(Ticket.assigned_engineer_id, Ticket.created_at, Ticket.resolved_at, Ticket.resolution_deadline,
                                 Ticket.satisfaction_rating)
                          .where(Ticket.assigned_engineer_id.in_(ids), Ticket.resolved_at.between(start, end))).all() if ids else []
    by_eng_active: dict[int, list[Ticket]] = defaultdict(list)
    for t in active:
        by_eng_active[t.assigned_engineer_id].append(t)
    by_eng_res = defaultdict(list)
    for r in resolved:
        by_eng_res[r.assigned_engineer_id].append(r)
    out = []
    for e in engineers:
        tickets = by_eng_active.get(e.id, [])
        statuses = Counter(sla_service.evaluate(t, now, ctx)["status"] for t in tickets)
        res = by_eng_res.get(e.id, [])
        with_dl = [r for r in res if r.resolution_deadline]
        ratings = [r.satisfaction_rating for r in res if r.satisfaction_rating]
        out.append({
            "engineer": {"id": e.id, "full_name": e.full_name, "email": e.email, "job_title": e.job_title},
            "is_available": e.is_available,
            "active": len(tickets),
            "by_priority": {p.value: sum(1 for t in tickets if t.priority == p.value) for p in Priority},
            "in_progress": sum(1 for t in tickets if t.status == S.IN_PROGRESS.value),
            "at_risk": statuses.get("at_risk", 0) + statuses.get("approaching", 0),
            "breached": statuses.get("breached", 0),
            "resolved": len(res),
            "avg_resolution_hours": _avg([_minutes(r.created_at, r.resolved_at) / 60 for r in res]),
            "sla_compliance": _pct(sum(1 for r in with_dl if r.resolved_at <= r.resolution_deadline), len(with_dl)),
            "csat": round(mean(ratings), 2) if ratings else None,
        })
    return out


def team_performance(db: Session, start: datetime, end: datetime) -> list[dict]:
    teams = db.scalars(select(SupportTeam).order_by(SupportTeam.name)).unique().all()
    resolved = db.execute(select(Ticket.assigned_team_id, Ticket.resolved_at, Ticket.resolution_deadline, Ticket.created_at)
                          .where(Ticket.resolved_at.between(start, end))).all()
    active = dict(db.execute(select(Ticket.assigned_team_id, func.count(Ticket.id)).where(Ticket.status.in_(ACTIVE))
                             .group_by(Ticket.assigned_team_id)).all())
    grouped = defaultdict(list)
    for r in resolved:
        grouped[r.assigned_team_id].append(r)
    out = []
    for t in teams:
        rows = grouped.get(t.id, [])
        with_dl = [r for r in rows if r.resolution_deadline]
        out.append({"team": {"id": t.id, "name": t.name}, "active": active.get(t.id, 0), "resolved": len(rows),
                    "sla_compliance": _pct(sum(1 for r in with_dl if r.resolved_at <= r.resolution_deadline), len(with_dl)),
                    "avg_resolution_hours": _avg([_minutes(r.created_at, r.resolved_at) / 60 for r in rows])})
    return out


def recent_activity(db: Session, user: User, limit: int = 12, scope=None) -> list[dict]:
    q = select(TicketActivity, Ticket.ticket_number, Ticket.title).join(Ticket, Ticket.id == TicketActivity.ticket_id)
    if scope is not None:
        q = q.where(scope)
    if not user.has(P.COMMENTS_INTERNAL):
        q = q.where(TicketActivity.is_internal.is_(False))
    rows = db.execute(q.order_by(TicketActivity.created_at.desc(), TicketActivity.id.desc()).limit(limit)).unique().all()
    return [{
        "id": a.id, "action": a.action, "old_value": a.old_value, "new_value": a.new_value, "created_at": a.created_at,
        "ticket_id": a.ticket_id, "ticket_number": number, "ticket_title": title,
        "user": {"id": a.user.id, "full_name": a.user.full_name} if a.user else None,
    } for a, number, title in rows]


def critical_incidents(db: Session, scope=None, limit: int = 6) -> list[Ticket]:
    return list(db.scalars(_scoped(select(Ticket), scope).where(Ticket.status.in_(ACTIVE), Ticket.priority == Priority.P1.value)
                           .order_by(Ticket.resolution_deadline.is_(None), Ticket.resolution_deadline).limit(limit)).unique())


def with_trend(current: dict, previous: dict, keys: list[str]) -> dict:
    trends = {}
    for k in keys:
        c, p = current.get(k), previous.get(k)
        trends[k] = round(((c - p) / p) * 100, 1) if (c is not None and p) else None
    return trends


def previous_range(start: datetime, end: datetime) -> tuple[datetime, datetime]:
    span = end - start
    return start - span - timedelta(seconds=1), start - timedelta(seconds=1)


def active_engineer_count(db: Session) -> int:
    return db.scalar(select(func.count(User.id)).join(Role).where(Role.name == RoleName.ENGINEER.value,
                                                                   User.is_active.is_(True))) or 0


def scope_for(db: Session, user: User):
    return access.scope_clause(db, user)
