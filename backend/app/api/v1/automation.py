"""Automation rules, system settings, recurring incidents and global search."""
from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.api.deps import get_current_user, require
from app.core.enums import ACTIVE_STATUSES, AutomationTrigger
from app.core.exceptions import NotFoundError, ValidationFailedError
from app.core.permissions import P
from app.database.connection import get_db
from app.models import AutomationRule, RecurringIncident, RecurringIncidentTicket, Ticket, User
from app.schemas.admin import AutomationRuleOut, AutomationRuleUpsert, RecurringIncidentOut, RecurringIncidentUpdate, SettingsUpdate
from app.schemas.common import Message
from app.services import access, audit_service, recurring_incident_service, settings_service, ticket_service as ts

router = APIRouter(tags=["Automation & Settings"])
_auto = require(P.AUTOMATION_MANAGE)

TRIGGER_HELP = {
    AutomationTrigger.TICKET_CREATED.value: {
        "description": "Runs when a ticket is created.",
        "conditions": {"priorities": "list of P1..P4 (empty = all)", "category_ids": "list of category ids (empty = all)"},
        "actions": {"auto_assign": "true to run the assignment engine"}},
    AutomationTrigger.UNACKNOWLEDGED.value: {
        "description": "Fires when a ticket has not been acknowledged within N minutes.",
        "conditions": {"minutes": "integer", "priorities": "list (empty = all)"},
        "actions": {"notify": "engineer | team_lead | manager", "escalate": "true to mark as escalated"}},
    AutomationTrigger.CRITICAL_UNRESOLVED.value: {
        "description": "Fires when a critical ticket stays unresolved for N hours.",
        "conditions": {"hours": "number", "priorities": "list (default P1)"},
        "actions": {"notify": "engineer | team_lead | manager", "escalate": "true to mark as escalated"}},
    AutomationTrigger.REPEATED_REOPEN.value: {
        "description": "Fires when a ticket has been reopened at least N times.",
        "conditions": {"count": "integer"},
        "actions": {"notify": "engineer | team_lead | manager", "escalate": "true to mark as escalated"}},
}


def _validate_rule(body: AutomationRuleUpsert) -> None:
    c, a = body.conditions, body.actions
    try:
        if "minutes" in c and int(c["minutes"]) < 1:
            raise ValueError
        if "hours" in c and float(c["hours"]) <= 0:
            raise ValueError
        if "count" in c and int(c["count"]) < 1:
            raise ValueError
        if "priorities" in c and any(p not in ("P1", "P2", "P3", "P4") for p in c["priorities"] or []):
            raise ValueError
        if "notify" in a and a["notify"] not in ("engineer", "team_lead", "manager"):
            raise ValueError
    except (TypeError, ValueError) as exc:
        raise ValidationFailedError("Invalid rule conditions or actions") from exc


@router.get("/automation/rules", response_model=list[AutomationRuleOut])
def list_rules(_: User = Depends(_auto), db: Session = Depends(get_db)):
    return db.scalars(select(AutomationRule).order_by(AutomationRule.id)).all()


@router.get("/automation/triggers")
def triggers(_: User = Depends(_auto)):
    return TRIGGER_HELP


@router.post("/automation/rules", response_model=AutomationRuleOut, status_code=201)
def create_rule(body: AutomationRuleUpsert, actor: User = Depends(_auto), db: Session = Depends(get_db)):
    _validate_rule(body)
    rule = AutomationRule(**{**body.model_dump(), "trigger_type": body.trigger_type.value})
    db.add(rule)
    db.flush()
    audit_service.record_audit(db, actor.id, "automation_rule.created", "automation_rule", rule.id, new=body.model_dump(mode="json"))
    db.commit()
    db.refresh(rule)
    return rule


@router.put("/automation/rules/{rule_id}", response_model=AutomationRuleOut)
def update_rule(rule_id: int, body: AutomationRuleUpsert, actor: User = Depends(_auto), db: Session = Depends(get_db)):
    rule = db.get(AutomationRule, rule_id)
    if rule is None:
        raise NotFoundError("Automation rule not found")
    _validate_rule(body)
    values = {**body.model_dump(), "trigger_type": body.trigger_type.value}
    old = {k: getattr(rule, k) for k in values}
    for k, v in values.items():
        setattr(rule, k, v)
    audit_service.record_audit(db, actor.id, "automation_rule.updated", "automation_rule", rule.id, old=old, new=values)
    db.commit()
    db.refresh(rule)
    return rule


@router.delete("/automation/rules/{rule_id}", response_model=Message)
def delete_rule(rule_id: int, actor: User = Depends(_auto), db: Session = Depends(get_db)):
    rule = db.get(AutomationRule, rule_id)
    if rule is None:
        raise NotFoundError("Automation rule not found")
    audit_service.record_audit(db, actor.id, "automation_rule.deleted", "automation_rule", rule.id, old={"name": rule.name})
    db.delete(rule)
    db.commit()
    return {"message": "Rule deleted"}


# ---- settings ---------------------------------------------------------------------------------
@router.get("/settings")
def get_settings_values(_: User = Depends(require(P.SETTINGS_MANAGE)), db: Session = Depends(get_db)):
    return {"values": settings_service.get_all(db), "schema": settings_service.describe()}


@router.put("/settings")
def update_settings(body: SettingsUpdate, actor: User = Depends(require(P.SETTINGS_MANAGE)), db: Session = Depends(get_db)):
    changed = settings_service.update_many(db, body.values)
    if changed:
        audit_service.record_audit(db, actor.id, "settings.updated", "system_settings", None,
                                   old={k: v[0] for k, v in changed.items()}, new={k: v[1] for k, v in changed.items()})
    db.commit()
    return {"values": settings_service.get_all(db), "schema": settings_service.describe()}


# ---- recurring incidents ------------------------------------------------------------------------
def _recurring_out(db: Session, r: RecurringIncident) -> dict:
    open_count = db.scalar(select(func.count(Ticket.id)).join(RecurringIncidentTicket, RecurringIncidentTicket.ticket_id == Ticket.id)
                           .where(RecurringIncidentTicket.recurring_incident_id == r.id,
                                  Ticket.status.in_([s.value for s in ACTIVE_STATUSES]))) or 0
    return {**{k: getattr(r, k) for k in ("id", "title", "category_id", "affected_service", "keywords", "occurrence_count",
                                          "status", "notes", "first_detected_at", "last_detected_at")},
            "category_name": r.category.name if r.category else None, "open_ticket_count": open_count}


@router.get("/recurring-incidents", response_model=list[RecurringIncidentOut])
def list_recurring(status: str | None = None, _: User = Depends(require(P.RECURRING_VIEW)), db: Session = Depends(get_db)):
    q = select(RecurringIncident)
    if status:
        q = q.where(RecurringIncident.status == status)
    rows = db.scalars(q.order_by(RecurringIncident.occurrence_count.desc(), RecurringIncident.last_detected_at.desc())).unique().all()
    return [_recurring_out(db, r) for r in rows]


@router.get("/recurring-incidents/{rid}")
def get_recurring(rid: int, user: User = Depends(require(P.RECURRING_VIEW)), db: Session = Depends(get_db)):
    r = db.get(RecurringIncident, rid)
    if r is None:
        raise NotFoundError("Recurring incident not found")
    tickets = db.scalars(select(Ticket).join(RecurringIncidentTicket, RecurringIncidentTicket.ticket_id == Ticket.id)
                         .where(RecurringIncidentTicket.recurring_incident_id == r.id).order_by(Ticket.created_at.desc())).unique().all()
    return {**_recurring_out(db, r), "tickets": ts.serialize_many(db, user, list(tickets))}


@router.put("/recurring-incidents/{rid}", response_model=RecurringIncidentOut)
def update_recurring(rid: int, body: RecurringIncidentUpdate, actor: User = Depends(require(P.RECURRING_MANAGE)),
                     db: Session = Depends(get_db)):
    r = db.get(RecurringIncident, rid)
    if r is None:
        raise NotFoundError("Recurring incident not found")
    changes = body.model_dump(exclude_unset=True)
    old = {k: getattr(r, k) for k in changes}
    for k, v in changes.items():
        setattr(r, k, v)
    audit_service.record_audit(db, actor.id, "recurring_incident.updated", "recurring_incident", r.id, old=old, new=changes)
    db.commit()
    return _recurring_out(db, r)


@router.post("/recurring-incidents/rescan")
def rescan(actor: User = Depends(require(P.RECURRING_MANAGE)), db: Session = Depends(get_db)):
    result = recurring_incident_service.rescan(db)
    audit_service.record_audit(db, actor.id, "recurring_incident.rescan", "recurring_incident", None, meta=result)
    db.commit()
    return result


@router.get("/tickets/{ticket_id}/related", tags=["Tickets"], summary="Recurring-pattern siblings of a ticket")
def related(ticket_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    ticket = ts.get_visible_ticket(db, user, ticket_id)
    cluster_ids = select(RecurringIncidentTicket.recurring_incident_id).where(RecurringIncidentTicket.ticket_id == ticket.id)
    q = (select(Ticket).join(RecurringIncidentTicket, RecurringIncidentTicket.ticket_id == Ticket.id)
         .where(RecurringIncidentTicket.recurring_incident_id.in_(cluster_ids), Ticket.id != ticket.id))
    scope = access.scope_clause(db, user)
    if scope is not None:
        q = q.where(scope)
    items = db.scalars(q.order_by(Ticket.created_at.desc()).limit(20)).unique().all()
    return ts.serialize_many(db, user, list(items))


# ---- global search --------------------------------------------------------------------------------
@router.get("/search", tags=["Search"], summary="Permission-aware global search")
def search(q: str = Query(..., min_length=1, max_length=100), user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    term = f"%{q.strip()}%"
    tq = select(Ticket).where(or_(Ticket.ticket_number.ilike(term), Ticket.title.ilike(term), Ticket.affected_service.ilike(term)))
    scope = access.scope_clause(db, user)
    if scope is not None:
        tq = tq.where(scope)
    tickets = db.scalars(tq.order_by(Ticket.updated_at.desc()).limit(8)).unique().all()
    result = {"tickets": [{"id": t.id, "ticket_number": t.ticket_number, "title": t.title, "status": t.status,
                           "priority": t.priority} for t in tickets], "users": [], "recurring": []}
    if user.has(P.USERS_VIEW) or user.has(P.USERS_MANAGE):
        users = db.scalars(select(User).where(or_(User.full_name.ilike(term), User.email.ilike(term))).limit(5)).unique().all()
        result["users"] = [{"id": u.id, "full_name": u.full_name, "email": u.email, "role": u.role_name} for u in users]
    if user.has(P.RECURRING_VIEW):
        rec = db.scalars(select(RecurringIncident).where(RecurringIncident.title.ilike(term)).limit(4)).unique().all()
        result["recurring"] = [{"id": r.id, "title": r.title, "occurrence_count": r.occurrence_count} for r in rec]
    return result
