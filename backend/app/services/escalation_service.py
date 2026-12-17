"""SLA threshold monitoring, escalation and time-based automation rules.

Runs from the background scheduler (``app.workers``) and from synchronous ticket operations.
"""
import logging
import uuid
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.enums import (
    ACTIVE_STATUSES,
    AutomationTrigger,
    EscalationTarget,
    NotificationType,
    RoleName,
    SLAType,
    TicketStatus as S,
)
from app.database.types import utcnow
from app.models import AutomationRule, EscalationEvent, EscalationRule, Ticket
from app.services import audit_service, lifecycle, notification_service as ns, sla_service

logger = logging.getLogger("app.escalation")


def _already_fired(db: Session, ticket: Ticket, rule_key: str) -> bool:
    return db.scalar(select(EscalationEvent.id).where(
        EscalationEvent.ticket_id == ticket.id, EscalationEvent.rule_key == rule_key,
        EscalationEvent.sla_cycle == ticket.sla_cycle)) is not None


def _targets(db: Session, ticket: Ticket, target: str) -> list[int]:
    if target == EscalationTarget.ENGINEER.value:
        return [ticket.assigned_engineer_id] if ticket.assigned_engineer_id else ns.team_lead_ids(db, ticket)
    if target == EscalationTarget.TEAM_LEAD.value:
        return ns.team_lead_ids(db, ticket)
    return ns.users_with_role(db, RoleName.MANAGER.value)


def escalate(
    db: Session,
    ticket: Ticket,
    reason: str,
    actor_id: int | None,
    now: datetime,
    rule_key: str | None = None,
    mark_escalated: bool = True,
    notify_target: str = EscalationTarget.TEAM_LEAD.value,
    kind: str = "escalation",
    escalation_rule_id: int | None = None,
    automation_rule_id: int | None = None,
    ctx: sla_service.SLAContext | None = None,
) -> EscalationEvent:
    """Record an escalation (history is preserved; the assignment is not changed)."""
    if mark_escalated:
        ticket.escalation_level = (ticket.escalation_level or 0) + 1
    event = EscalationEvent(
        ticket_id=ticket.id, rule_key=rule_key or f"manual:{uuid.uuid4().hex[:12]}",
        escalation_rule_id=escalation_rule_id, automation_rule_id=automation_rule_id, kind=kind,
        level=ticket.escalation_level or 0, reason=reason[:500], triggered_by_id=actor_id,
        assignee_at_time_id=ticket.assigned_engineer_id, sla_cycle=ticket.sla_cycle, created_at=now,
    )
    db.add(event)
    if mark_escalated and ticket.status != S.ESCALATED.value and lifecycle.can_transition(ticket.status, S.ESCALATED.value):
        lifecycle.set_status(db, ticket, S.ESCALATED, actor_id, now, meta={"reason": reason}, ctx=ctx)
    ticket.updated_at = now
    if mark_escalated:
        action = "escalated"
    else:
        action = "sla_warning" if kind == "warning" else "automation_alert"
    audit_service.record_activity(
        db, ticket, actor_id, action,
        new=f"Level {ticket.escalation_level}" if mark_escalated else reason,
        meta={"reason": reason, "rule": rule_key, "automatic": actor_id is None},
        # Warnings and automation alerts are staff workflow; requesters only see the escalation itself.
        is_internal=not mark_escalated,
    )
    if kind == "warning":
        ntype, title = NotificationType.SLA_WARNING.value, f"SLA warning · {ticket.ticket_number}"
    elif "breach" in reason.lower():
        ntype, title = NotificationType.SLA_BREACH.value, f"SLA breached · {ticket.ticket_number}"
    else:
        ntype, title = NotificationType.ESCALATION.value, f"Escalated · {ticket.ticket_number}"
    recipients = set(_targets(db, ticket, notify_target))
    if mark_escalated and ticket.assigned_engineer_id:
        recipients.add(ticket.assigned_engineer_id)
    ns.notify(db, recipients, title, f"{ticket.title} — {reason}", ntype, ticket, exclude=[actor_id])
    ns.ticket_touched(db, ticket)
    return event


def _fire(db: Session, ticket: Ticket, now: datetime, **kwargs) -> bool:
    """Fire an automated escalation inside a savepoint so a duplicate never aborts the run."""
    try:
        with db.begin_nested():
            escalate(db, ticket, actor_id=None, now=now, **kwargs)
        return True
    except IntegrityError:
        return False


def run_sla_checks(db: Session, now: datetime | None = None) -> dict:
    now = now or utcnow()
    ctx = sla_service.SLAContext(db)
    rules = list(db.scalars(select(EscalationRule).where(EscalationRule.is_active.is_(True))
                            .order_by(EscalationRule.threshold_percentage)))
    tickets = db.scalars(select(Ticket).where(
        Ticket.status.in_([s.value for s in ACTIVE_STATUSES]), Ticket.resolution_deadline.is_not(None))).unique().all()
    fired = 0
    for ticket in tickets:
        info = sla_service.evaluate(ticket, now, ctx)
        for rule in rules:
            if rule.priority and rule.priority != ticket.priority:
                continue
            key = f"esc:{rule.id}"
            if rule.sla_type == SLAType.RESPONSE.value:
                if ticket.first_response_at is not None or ticket.response_deadline is None:
                    continue
                total = (ticket.sla_policy.response_time_minutes * 60) if ticket.sla_policy else None
                if not total:
                    continue
                remaining = info["response_remaining_seconds"]
                pct = 100.0 if remaining is None else (1 - remaining / total) * 100
                label = "response"
            else:
                if info["is_paused"]:
                    continue
                pct = info["percent_consumed"] or 0
                label = "resolution"
            if pct < rule.threshold_percentage or _already_fired(db, ticket, key):
                continue
            breached = rule.threshold_percentage >= 100
            reason = (f"{label.capitalize()} SLA breached" if breached
                      else f"{int(pct)}% of {label} SLA consumed (threshold {rule.threshold_percentage}%)")
            if _fire(db, ticket, now, reason=reason, rule_key=key, mark_escalated=rule.mark_escalated,
                     notify_target=rule.target_role, kind="escalation" if rule.mark_escalated else "warning",
                     escalation_rule_id=rule.id, ctx=ctx):
                fired += 1
    return {"tickets_checked": len(tickets), "events": fired}


def run_automation_checks(db: Session, now: datetime | None = None) -> dict:
    now = now or utcnow()
    fired = 0
    rules = db.scalars(select(AutomationRule).where(AutomationRule.is_active.is_(True))).all()
    for rule in rules:
        cond, actions = rule.conditions or {}, rule.actions or {}
        priorities = cond.get("priorities") or None
        key = f"auto:{rule.id}"
        if rule.trigger_type == AutomationTrigger.UNACKNOWLEDGED.value:
            cutoff = now - timedelta(minutes=int(cond.get("minutes", 30)))
            q = select(Ticket).where(Ticket.acknowledged_at.is_(None), Ticket.first_response_at.is_(None),
                                     Ticket.status.in_([S.OPEN.value, S.ASSIGNED.value, S.REOPENED.value]),
                                     Ticket.created_at <= cutoff)
            reason_t = "Not acknowledged within {m} minutes".format(m=cond.get("minutes", 30))
        elif rule.trigger_type == AutomationTrigger.CRITICAL_UNRESOLVED.value:
            cutoff = now - timedelta(hours=float(cond.get("hours", 2)))
            priorities = priorities or ["P1"]
            q = select(Ticket).where(Ticket.status.in_([s.value for s in ACTIVE_STATUSES]),
                                     Ticket.sla_started_at <= cutoff)
            reason_t = "Critical incident unresolved for over {h} hours".format(h=cond.get("hours", 2))
        else:
            continue
        if priorities:
            q = q.where(Ticket.priority.in_(priorities))
        for ticket in db.scalars(q).unique():
            if _already_fired(db, ticket, key):
                continue
            if _fire(db, ticket, now, reason=reason_t, rule_key=key,
                     mark_escalated=bool(actions.get("escalate", False)),
                     notify_target=actions.get("notify", EscalationTarget.TEAM_LEAD.value),
                     kind="escalation" if actions.get("escalate") else "notify", automation_rule_id=rule.id):
                fired += 1
    return {"events": fired}


def check_reopen_rules(db: Session, ticket: Ticket, now: datetime) -> bool:
    rules = db.scalars(select(AutomationRule).where(
        AutomationRule.is_active.is_(True), AutomationRule.trigger_type == AutomationTrigger.REPEATED_REOPEN.value)).all()
    for rule in rules:
        threshold = int((rule.conditions or {}).get("count", 2))
        if ticket.reopen_count >= threshold:
            key = f"auto:{rule.id}:r{ticket.reopen_count}"
            if not _already_fired(db, ticket, key):
                return _fire(db, ticket, now, reason=f"Ticket reopened {ticket.reopen_count} times", rule_key=key,
                             mark_escalated=bool((rule.actions or {}).get("escalate", True)),
                             notify_target=(rule.actions or {}).get("notify", EscalationTarget.TEAM_LEAD.value),
                             automation_rule_id=rule.id)
    return False


def run_all(db: Session, now: datetime | None = None) -> dict:
    now = now or utcnow()
    result = {"sla": run_sla_checks(db, now), "automation": run_automation_checks(db, now)}
    db.commit()
    return result
