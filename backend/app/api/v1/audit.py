from datetime import date, datetime, time, timezone

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.api.deps import Pagination, require
from app.core.permissions import P
from app.database.connection import get_db
from app.models import AuditLog, Ticket, User
from app.schemas.admin import AuditLogOut
from app.schemas.common import Page, make_page

router = APIRouter(prefix="/audit-logs", tags=["Audit"])


@router.get("", response_model=Page[AuditLogOut], summary="Append-only audit log (read only)")
def list_audit_logs(
    q: str | None = Query(None, description="Search action, entity id or IP"),
    user_id: int | None = None,
    action: str | None = Query(None, description="Action prefix, e.g. 'ticket.' or 'auth.login'"),
    entity_type: str | None = None,
    ticket: str | None = Query(None, description="Ticket number, e.g. INC-2026-0001"),
    date_from: date | None = None,
    date_to: date | None = None,
    pg: Pagination = Depends(),
    _: User = Depends(require(P.AUDIT_VIEW)),
    db: Session = Depends(get_db),
):
    query = select(AuditLog)
    if q:
        term = f"%{q}%"
        query = query.where(or_(AuditLog.action.ilike(term), AuditLog.entity_id.ilike(term), AuditLog.ip_address.ilike(term)))
    if user_id:
        query = query.where(AuditLog.user_id == user_id)
    if action:
        query = query.where(AuditLog.action.like(f"{action}%"))
    if entity_type:
        query = query.where(AuditLog.entity_type == entity_type)
    if ticket:
        ids = select(Ticket.id).where(Ticket.ticket_number == ticket.strip().upper())
        query = query.where(or_(AuditLog.ticket_id.in_(ids), AuditLog.entity_id == ticket.strip().upper()))
    if date_from:
        query = query.where(AuditLog.created_at >= datetime.combine(date_from, time.min, tzinfo=timezone.utc))
    if date_to:
        query = query.where(AuditLog.created_at <= datetime.combine(date_to, time.max, tzinfo=timezone.utc))
    total = db.scalar(select(func.count()).select_from(query.with_only_columns(AuditLog.id).subquery())) or 0
    items = db.scalars(query.order_by(AuditLog.created_at.desc(), AuditLog.id.desc())
                       .offset((pg.page - 1) * pg.page_size).limit(pg.page_size)).unique().all()
    return make_page(items, total, pg.page, pg.page_size)


@router.get("/actions", summary="Distinct audit actions (for filters)")
def actions(_: User = Depends(require(P.AUDIT_VIEW)), db: Session = Depends(get_db)):
    return sorted(db.scalars(select(AuditLog.action).distinct()).all())
