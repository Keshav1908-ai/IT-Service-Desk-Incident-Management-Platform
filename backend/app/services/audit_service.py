"""Audit trail and ticket activity recording (append-only)."""
from typing import Any

from sqlalchemy.orm import Session

from app.core.logging import client_ip_ctx, redact
from app.models import AuditLog, Ticket, TicketActivity


def _jsonable(value: Any) -> Any:
    if value is None or isinstance(value, (dict, list)):
        return redact(value) if value is not None else None
    return {"value": str(value)}


def record_audit(
    db: Session,
    actor_id: int | None,
    action: str,
    entity_type: str,
    entity_id: Any = None,
    old: Any = None,
    new: Any = None,
    meta: dict | None = None,
    ticket_id: int | None = None,
) -> AuditLog:
    entry = AuditLog(
        user_id=actor_id,
        action=action,
        entity_type=entity_type,
        entity_id=str(entity_id) if entity_id is not None else None,
        ticket_id=ticket_id,
        old_value=_jsonable(old),
        new_value=_jsonable(new),
        meta=redact(meta) if meta else None,
        ip_address=client_ip_ctx.get(),
    )
    db.add(entry)
    return entry


def _short(value: Any) -> str | None:
    if value is None:
        return None
    s = str(value)
    return s if len(s) <= 500 else s[:497] + "..."


def record_activity(
    db: Session,
    ticket: Ticket,
    actor_id: int | None,
    action: str,
    old: Any = None,
    new: Any = None,
    meta: dict | None = None,
    is_internal: bool = False,
    audit: bool = True,
) -> TicketActivity:
    """Adds a ticket timeline entry and (by default) a mirrored audit-log entry."""
    activity = TicketActivity(
        ticket_id=ticket.id,
        user_id=actor_id,
        action=action,
        old_value=_short(old),
        new_value=_short(new),
        meta=redact(meta) if meta else None,
        is_internal=is_internal,
    )
    db.add(activity)
    if audit:
        record_audit(
            db, actor_id, f"ticket.{action}", "ticket", ticket.ticket_number,
            old=old, new=new, meta=meta, ticket_id=ticket.id,
        )
    return activity
