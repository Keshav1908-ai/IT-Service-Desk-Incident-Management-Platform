from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.deps import DateRange, get_current_user, require
from app.core.enums import ACTIVE_STATUSES, Priority, TicketStatus as S
from app.core.permissions import P
from app.database.connection import get_db
from app.database.types import utcnow
from app.models import Ticket, User
from app.services import analytics_service as an, sla_service, ticket_service as ts

router = APIRouter(prefix="/dashboard", tags=["Dashboards"])
analytics_router = APIRouter(prefix="/analytics", tags=["Analytics"])

ACTIVE = [s.value for s in ACTIVE_STATUSES]


def _period(dr: DateRange) -> dict:
    return {"range": dr.range, "start": dr.start, "end": dr.end}


def _kpis(db: Session, dr: DateRange, scope=None) -> dict:
    cur = an.period_metrics(db, dr.start, dr.end, scope)
    ps, pe = an.previous_range(dr.start, dr.end)
    prev = an.period_metrics(db, ps, pe, scope)
    return {"current": cur, "previous": prev,
            "trend": an.with_trend(cur, prev, ["created", "resolved", "sla_compliance",
                                               "avg_first_response_minutes", "avg_resolution_minutes"])}


@router.get("/admin", summary="Administrator dashboard")
def admin_dashboard(dr: DateRange = Depends(), user: User = Depends(require(P.DASHBOARD_ADMIN)), db: Session = Depends(get_db)):
    total = db.scalar(select(func.count(Ticket.id))) or 0
    resolved_total = db.scalar(select(func.count(Ticket.id)).where(Ticket.status.in_([S.RESOLVED.value, S.CLOSED.value]))) or 0
    return {
        "period": _period(dr),
        "totals": {"all_time": total, "resolved_all_time": resolved_total, **an.current_counts(db),
                   "active_engineers": an.active_engineer_count(db)},
        "kpis": _kpis(db, dr),
        "volume": an.volume_series(db, dr.start, dr.end),
        "by_priority": an.distribution(db, "priority", dr.start, dr.end),
        "by_category": an.distribution(db, "category_id", dr.start, dr.end),
        "by_status": an.distribution(db, "status", None, None, active_only=False),
        "sla_trend": an.sla_compliance_trend(db, dr.start, dr.end),
        "monthly_resolution": an.monthly_resolution(db),
        "sla_health": an.sla_health(db),
        "critical": ts.serialize_many(db, user, an.critical_incidents(db)),
        "workload": an.engineer_workload(db, dr.start, dr.end),
        "recent_activity": an.recent_activity(db, user),
    }


@router.get("/manager", summary="IT manager dashboard")
def manager_dashboard(dr: DateRange = Depends(), user: User = Depends(require(P.DASHBOARD_MANAGER)), db: Session = Depends(get_db)):
    health = an.sla_health(db, with_lists=True)
    return {
        "period": _period(dr),
        "totals": an.current_counts(db),
        "kpis": _kpis(db, dr),
        "sla_health": {"counts": health["counts"], "total_active": health["total_active"]},
        "at_risk": ts.serialize_many(db, user, health["at_risk"]),
        "breached": ts.serialize_many(db, user, health["breached"]),
        "volume": an.volume_series(db, dr.start, dr.end),
        "by_department": an.distribution(db, "affected_department_id", dr.start, dr.end),
        "by_priority": an.distribution(db, "priority", None, None, active_only=True),
        "workload": an.engineer_workload(db, dr.start, dr.end),
        "teams": an.team_performance(db, dr.start, dr.end),
        "critical": ts.serialize_many(db, user, an.critical_incidents(db)),
        "recent_activity": an.recent_activity(db, user),
    }


@router.get("/engineer", summary="Support engineer dashboard")
def engineer_dashboard(dr: DateRange = Depends(), user: User = Depends(require(P.DASHBOARD_ENGINEER)), db: Session = Depends(get_db)):
    now = utcnow()
    mine = db.scalars(select(Ticket).where(Ticket.assigned_engineer_id == user.id, Ticket.status.in_(ACTIVE))).unique().all()
    ctx = sla_service.SLAContext(db)
    approaching = []
    for t in mine:
        st = sla_service.evaluate(t, now, ctx)["status"]
        if st in ("approaching", "at_risk", "breached"):
            approaching.append(t)
    approaching.sort(key=lambda t: t.resolution_deadline or now)
    recent = db.scalars(select(Ticket).where(Ticket.assigned_engineer_id == user.id)
                        .order_by(Ticket.updated_at.desc()).limit(8)).unique().all()
    personal = an.engineer_workload(db, dr.start, dr.end, engineer_ids=[user.id])
    queue_scope = an.scope_for(db, user)
    unassigned = db.scalar(select(func.count(Ticket.id)).where(queue_scope, Ticket.assigned_engineer_id.is_(None),
                                                               Ticket.status.in_(ACTIVE))) or 0
    return {
        "period": _period(dr),
        "totals": {
            "assigned": len(mine),
            "open": sum(1 for t in mine if t.status in (S.OPEN.value, S.ASSIGNED.value, S.ACKNOWLEDGED.value, S.REOPENED.value)),
            "in_progress": sum(1 for t in mine if t.status == S.IN_PROGRESS.value),
            "pending": sum(1 for t in mine if t.status in (S.PENDING_REQUESTER.value, S.PENDING_EXTERNAL.value)),
            "critical": sum(1 for t in mine if t.priority == Priority.P1.value),
            "approaching_sla": len(approaching),
            "team_queue": unassigned,
        },
        "personal": personal[0] if personal else None,
        "kpis": _kpis(db, dr, Ticket.assigned_engineer_id == user.id),
        "approaching": ts.serialize_many(db, user, approaching[:8]),
        "critical": ts.serialize_many(db, user, [t for t in mine if t.priority == Priority.P1.value][:6]),
        "recent": ts.serialize_many(db, user, recent),
        "by_priority": an.distribution(db, "priority", None, None, Ticket.assigned_engineer_id == user.id, active_only=True),
        "volume": an.volume_series(db, dr.start, dr.end, Ticket.assigned_engineer_id == user.id),
        "recent_activity": an.recent_activity(db, user, scope=Ticket.assigned_engineer_id == user.id),
    }


@router.get("/requester", summary="Employee / requester dashboard")
def requester_dashboard(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    scope = Ticket.requester_id == user.id
    rows = db.execute(select(Ticket.status, func.count(Ticket.id)).where(scope).group_by(Ticket.status)).all()
    counts = dict(rows)
    recent = db.scalars(select(Ticket).where(scope).order_by(Ticket.updated_at.desc()).limit(8)).unique().all()
    return {
        "totals": {
            "submitted": sum(counts.values()),
            "open": sum(v for k, v in counts.items() if k in ACTIVE),
            "awaiting_me": counts.get(S.PENDING_REQUESTER.value, 0),
            "resolved": counts.get(S.RESOLVED.value, 0) + counts.get(S.CLOSED.value, 0),
        },
        "recent": ts.serialize_many(db, user, recent),
        "recent_activity": an.recent_activity(db, user, scope=scope),
    }


# ---------------------------------------------------------------------------- analytics
_analytics_user = require(P.REPORTS_VIEW)


@analytics_router.get("/ticket-volume", summary="Created vs resolved over time")
def ticket_volume(dr: DateRange = Depends(), _: User = Depends(_analytics_user), db: Session = Depends(get_db)):
    return an.volume_series(db, dr.start, dr.end)


@analytics_router.get("/priority-distribution")
def priority_distribution(dr: DateRange = Depends(), _: User = Depends(_analytics_user), db: Session = Depends(get_db)):
    return an.distribution(db, "priority", dr.start, dr.end)


@analytics_router.get("/category-distribution")
def category_distribution(dr: DateRange = Depends(), _: User = Depends(_analytics_user), db: Session = Depends(get_db)):
    return an.distribution(db, "category_id", dr.start, dr.end)


@analytics_router.get("/department-distribution")
def department_distribution(dr: DateRange = Depends(), _: User = Depends(_analytics_user), db: Session = Depends(get_db)):
    return an.distribution(db, "affected_department_id", dr.start, dr.end)


@analytics_router.get("/sla-compliance")
def sla_compliance(dr: DateRange = Depends(), _: User = Depends(_analytics_user), db: Session = Depends(get_db)):
    return {"trend": an.sla_compliance_trend(db, dr.start, dr.end), "teams": an.team_performance(db, dr.start, dr.end)}


@analytics_router.get("/resolution-time")
def resolution_time(_: User = Depends(_analytics_user), db: Session = Depends(get_db)):
    return an.monthly_resolution(db, months=12)


@analytics_router.get("/engineer-workload")
def engineer_workload(dr: DateRange = Depends(), _: User = Depends(require(P.WORKLOAD_VIEW)), db: Session = Depends(get_db)):
    return {"engineers": an.engineer_workload(db, dr.start, dr.end), "teams": an.team_performance(db, dr.start, dr.end)}
