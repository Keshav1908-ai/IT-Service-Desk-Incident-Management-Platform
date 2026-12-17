from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import require
from app.core.enums import ACTIVE_STATUSES
from app.core.exceptions import ConflictError, NotFoundError, ValidationFailedError
from app.core.permissions import P
from app.database.connection import get_db
from app.database.types import utcnow
from app.models import BusinessCalendar, BusinessHoliday, EscalationRule, SLAPolicy, Ticket, User
from app.schemas.admin import (
    CalendarOut,
    CalendarUpsert,
    EscalationRuleOut,
    EscalationRuleUpsert,
    HolidayCreate,
    HolidayOut,
    SLAPolicyCreate,
    SLAPolicyOut,
    SLAPolicyUpdate,
)
from app.schemas.common import Message
from app.services import analytics_service as an, audit_service, escalation_service, sla_service, ticket_service as ts

router = APIRouter(prefix="/sla", tags=["SLA"])
_view = require(P.SLA_VIEW, P.SLA_MANAGE, any_of=True)
_manage = require(P.SLA_MANAGE)


@router.get("/overview", summary="SLA health across active tickets")
def overview(user: User = Depends(_view), db: Session = Depends(get_db)):
    health = an.sla_health(db, with_lists=True, limit=10)
    return {"counts": health["counts"], "total_active": health["total_active"],
            "at_risk": ts.serialize_many(db, user, health["at_risk"]),
            "breached": ts.serialize_many(db, user, health["breached"])}


def _by_status(db: Session, user: User, statuses: set[str]):
    now, ctx = utcnow(), sla_service.SLAContext(db)
    tickets = db.scalars(select(Ticket).where(Ticket.status.in_([s.value for s in ACTIVE_STATUSES]))).unique().all()
    matched = [t for t in tickets if sla_service.evaluate(t, now, ctx)["status"] in statuses]
    matched.sort(key=lambda t: t.resolution_deadline or now)
    return ts.serialize_many(db, user, matched)


@router.get("/breached", summary="Active tickets that have breached SLA")
def breached(user: User = Depends(_view), db: Session = Depends(get_db)):
    return _by_status(db, user, {"breached"})


@router.get("/at-risk", summary="Active tickets approaching or at risk of breaching SLA")
def at_risk(user: User = Depends(_view), db: Session = Depends(get_db)):
    return _by_status(db, user, {"at_risk", "approaching"})


@router.post("/run-checks", summary="Run SLA/escalation checks now (normally done by the scheduler)")
def run_checks(_: User = Depends(_manage), db: Session = Depends(get_db)):
    return escalation_service.run_all(db)


# ---- policies ----------------------------------------------------------------------------
@router.get("/policies", response_model=list[SLAPolicyOut])
def list_policies(_: User = Depends(_view), db: Session = Depends(get_db)):
    return db.scalars(select(SLAPolicy).order_by(SLAPolicy.priority, SLAPolicy.id)).unique().all()


@router.post("/policies", response_model=SLAPolicyOut, status_code=201)
def create_policy(body: SLAPolicyCreate, actor: User = Depends(_manage), db: Session = Depends(get_db)):
    if db.get(BusinessCalendar, body.business_calendar_id) is None:
        raise ValidationFailedError("Business calendar not found")
    if body.resolution_time_minutes < body.response_time_minutes:
        raise ValidationFailedError("Resolution target must be greater than or equal to the response target")
    policy = SLAPolicy(**{**body.model_dump(), "priority": body.priority.value})
    db.add(policy)
    db.flush()
    audit_service.record_audit(db, actor.id, "sla_policy.created", "sla_policy", policy.id, new=body.model_dump(mode="json"))
    db.commit()
    db.refresh(policy)
    return policy


@router.put("/policies/{policy_id}", response_model=SLAPolicyOut)
def update_policy(policy_id: int, body: SLAPolicyUpdate, actor: User = Depends(_manage), db: Session = Depends(get_db)):
    policy = db.get(SLAPolicy, policy_id)
    if policy is None:
        raise NotFoundError("SLA policy not found")
    changes = body.model_dump(exclude_unset=True, exclude={"recalculate_open_tickets"})
    if "business_calendar_id" in changes and db.get(BusinessCalendar, changes["business_calendar_id"]) is None:
        raise ValidationFailedError("Business calendar not found")
    old = {k: getattr(policy, k) for k in changes}
    for k, v in changes.items():
        setattr(policy, k, v)
    if policy.resolution_time_minutes < policy.response_time_minutes:
        raise ValidationFailedError("Resolution target must be greater than or equal to the response target")
    db.flush()
    recalculated = 0
    if body.recalculate_open_tickets:
        ctx = sla_service.SLAContext(db)
        for t in db.scalars(select(Ticket).where(Ticket.sla_policy_id == policy.id,
                                                 Ticket.status.in_([s.value for s in ACTIVE_STATUSES]))).unique():
            sla_service.apply_sla(db, t, ctx=ctx)
            recalculated += 1
    audit_service.record_audit(db, actor.id, "sla_policy.updated", "sla_policy", policy.id, old=old, new=changes,
                               meta={"recalculated_tickets": recalculated})
    db.commit()
    db.refresh(policy)
    return policy


# ---- calendars -----------------------------------------------------------------------------
@router.get("/calendars", response_model=list[CalendarOut])
def list_calendars(_: User = Depends(_view), db: Session = Depends(get_db)):
    return db.scalars(select(BusinessCalendar).order_by(BusinessCalendar.id)).unique().all()


@router.post("/calendars", response_model=CalendarOut, status_code=201)
def create_calendar(body: CalendarUpsert, actor: User = Depends(_manage), db: Session = Depends(get_db)):
    if db.scalar(select(BusinessCalendar.id).where(BusinessCalendar.name == body.name)):
        raise ConflictError("A calendar with this name already exists")
    cal = BusinessCalendar(name=body.name, timezone=body.timezone, configuration=body.configuration.model_dump())
    db.add(cal)
    db.flush()
    audit_service.record_audit(db, actor.id, "calendar.created", "business_calendar", cal.id, new=body.model_dump(mode="json"))
    db.commit()
    db.refresh(cal)
    return cal


@router.put("/calendars/{calendar_id}", response_model=CalendarOut)
def update_calendar(calendar_id: int, body: CalendarUpsert, actor: User = Depends(_manage), db: Session = Depends(get_db)):
    cal = db.get(BusinessCalendar, calendar_id)
    if cal is None:
        raise NotFoundError("Calendar not found")
    cfg = body.configuration
    if cfg.mode == "business" and (not cfg.work_days or cfg.end <= cfg.start):
        raise ValidationFailedError("Business calendars need at least one working day and an end time after the start time")
    old = {"name": cal.name, "timezone": cal.timezone, "configuration": cal.configuration}
    cal.name, cal.timezone, cal.configuration = body.name, body.timezone, cfg.model_dump()
    audit_service.record_audit(db, actor.id, "calendar.updated", "business_calendar", cal.id, old=old, new=body.model_dump(mode="json"))
    db.commit()
    db.refresh(cal)
    return cal


@router.post("/calendars/{calendar_id}/holidays", response_model=HolidayOut, status_code=201)
def add_holiday(calendar_id: int, body: HolidayCreate, actor: User = Depends(_manage), db: Session = Depends(get_db)):
    if db.get(BusinessCalendar, calendar_id) is None:
        raise NotFoundError("Calendar not found")
    if db.scalar(select(BusinessHoliday.id).where(BusinessHoliday.calendar_id == calendar_id,
                                                   BusinessHoliday.holiday_date == body.holiday_date)):
        raise ConflictError("This date is already a holiday")
    h = BusinessHoliday(calendar_id=calendar_id, **body.model_dump())
    db.add(h)
    db.flush()
    audit_service.record_audit(db, actor.id, "calendar.holiday_added", "business_calendar", calendar_id, new=body.model_dump(mode="json"))
    db.commit()
    return h


@router.delete("/calendars/{calendar_id}/holidays/{holiday_id}", response_model=Message)
def remove_holiday(calendar_id: int, holiday_id: int, actor: User = Depends(_manage), db: Session = Depends(get_db)):
    h = db.get(BusinessHoliday, holiday_id)
    if h is None or h.calendar_id != calendar_id:
        raise NotFoundError("Holiday not found")
    audit_service.record_audit(db, actor.id, "calendar.holiday_removed", "business_calendar", calendar_id,
                               old={"date": h.holiday_date.isoformat(), "description": h.description})
    db.delete(h)
    db.commit()
    return {"message": "Holiday removed"}


# ---- escalation thresholds -------------------------------------------------------------------
@router.get("/escalation-rules", response_model=list[EscalationRuleOut])
def list_rules(_: User = Depends(_view), db: Session = Depends(get_db)):
    return db.scalars(select(EscalationRule).order_by(EscalationRule.sla_type, EscalationRule.threshold_percentage)).all()


def _rule_values(body: EscalationRuleUpsert) -> dict:
    data = body.model_dump()
    data["priority"] = body.priority.value if body.priority else None
    data["sla_type"] = body.sla_type.value
    data["target_role"] = body.target_role.value
    return data


@router.post("/escalation-rules", response_model=EscalationRuleOut, status_code=201)
def create_rule(body: EscalationRuleUpsert, actor: User = Depends(_manage), db: Session = Depends(get_db)):
    rule = EscalationRule(**_rule_values(body))
    db.add(rule)
    db.flush()
    audit_service.record_audit(db, actor.id, "escalation_rule.created", "escalation_rule", rule.id, new=_rule_values(body))
    db.commit()
    return rule


@router.put("/escalation-rules/{rule_id}", response_model=EscalationRuleOut)
def update_rule(rule_id: int, body: EscalationRuleUpsert, actor: User = Depends(_manage), db: Session = Depends(get_db)):
    rule = db.get(EscalationRule, rule_id)
    if rule is None:
        raise NotFoundError("Escalation rule not found")
    values = _rule_values(body)
    old = {k: getattr(rule, k) for k in values}
    for k, v in values.items():
        setattr(rule, k, v)
    audit_service.record_audit(db, actor.id, "escalation_rule.updated", "escalation_rule", rule.id, old=old, new=values)
    db.commit()
    return rule


@router.delete("/escalation-rules/{rule_id}", response_model=Message)
def delete_rule(rule_id: int, actor: User = Depends(_manage), db: Session = Depends(get_db)):
    rule = db.get(EscalationRule, rule_id)
    if rule is None:
        raise NotFoundError("Escalation rule not found")
    audit_service.record_audit(db, actor.id, "escalation_rule.deleted", "escalation_rule", rule.id, old={"name": rule.name})
    db.delete(rule)
    db.commit()
    return {"message": "Rule deleted"}
