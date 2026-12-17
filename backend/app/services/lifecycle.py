"""Explicit incident status transition ruleset."""
from datetime import datetime

from sqlalchemy.orm import Session

from app.core.enums import STATUS_LABELS, TicketStatus as S
from app.core.exceptions import InvalidTransitionError
from app.models import Ticket
from app.services import audit_service, sla_service

_ACTIVE_WORK = {S.IN_PROGRESS, S.PENDING_REQUESTER, S.PENDING_EXTERNAL, S.ESCALATED, S.RESOLVED}

TRANSITIONS: dict[S, set[S]] = {
    S.OPEN: {S.ACKNOWLEDGED, S.ASSIGNED, S.IN_PROGRESS, S.ESCALATED, S.RESOLVED},
    S.ACKNOWLEDGED: {S.ASSIGNED} | _ACTIVE_WORK,
    S.ASSIGNED: {S.OPEN} | _ACTIVE_WORK,
    S.IN_PROGRESS: {S.ASSIGNED, S.PENDING_REQUESTER, S.PENDING_EXTERNAL, S.ESCALATED, S.RESOLVED},
    S.PENDING_REQUESTER: {S.IN_PROGRESS, S.PENDING_EXTERNAL, S.ESCALATED, S.RESOLVED},
    S.PENDING_EXTERNAL: {S.IN_PROGRESS, S.PENDING_REQUESTER, S.ESCALATED, S.RESOLVED},
    S.ESCALATED: {S.ASSIGNED, S.IN_PROGRESS, S.PENDING_REQUESTER, S.PENDING_EXTERNAL, S.RESOLVED},
    S.RESOLVED: {S.CLOSED, S.REOPENED},
    S.CLOSED: {S.REOPENED},
    S.REOPENED: {S.ACKNOWLEDGED, S.ASSIGNED} | _ACTIVE_WORK,
}


def can_transition(current: str, target: str) -> bool:
    try:
        return S(target) in TRANSITIONS[S(current)]
    except ValueError:
        return False


def set_status(
    db: Session,
    ticket: Ticket,
    new_status: S | str,
    actor_id: int | None,
    now: datetime,
    meta: dict | None = None,
    ctx: sla_service.SLAContext | None = None,
) -> str:
    """Validates and applies a status change (with SLA pause/resume). Returns the old status."""
    new = S(new_status)
    old = ticket.status
    if old == new.value:
        return old
    if not can_transition(old, new.value):
        raise InvalidTransitionError(
            f"Cannot move a ticket from '{STATUS_LABELS[S(old)]}' to '{STATUS_LABELS[new]}'",
            details={"from": old, "to": new.value},
        )
    sla_service.on_status_change(db, ticket, old, new.value, now, ctx)
    ticket.status = new.value
    ticket.updated_at = now
    audit_service.record_activity(db, ticket, actor_id, "status_changed", old=old, new=new.value, meta=meta)
    return old
