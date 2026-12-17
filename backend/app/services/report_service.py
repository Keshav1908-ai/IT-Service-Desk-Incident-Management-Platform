"""Report builders shared by the report endpoints and CSV export (single source of truth)."""
from __future__ import annotations

import csv
import io
from collections import Counter, defaultdict
from datetime import datetime
from statistics import mean

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.enums import PRIORITY_LABELS, STATUS_LABELS, Priority, TicketStatus as S
from app.core.exceptions import ValidationFailedError
from app.database.types import utcnow
from app.models import Department, RecurringIncident, RecurringIncidentTicket, Ticket
from app.services import analytics_service as an, sla_service

REPORTS = ("incidents", "sla", "engineers", "departments", "priority", "resolution", "recurring")


def _fmt(dt: datetime | None) -> str:
    return dt.strftime("%Y-%m-%d %H:%M") if dt else ""


def _hours(a, b) -> float | None:
    return round((b - a).total_seconds() / 3600, 2) if a and b else None


def _ticket_query(start: datetime, end: datetime, filters: dict):
    q = select(Ticket).where(Ticket.created_at.between(start, end))
    if filters.get("priority"):
        q = q.where(Ticket.priority.in_(filters["priority"]))
    if filters.get("status"):
        q = q.where(Ticket.status.in_(filters["status"]))
    if filters.get("category_id"):
        q = q.where(Ticket.category_id.in_(filters["category_id"]))
    if filters.get("department_id"):
        q = q.where(Ticket.affected_department_id.in_(filters["department_id"]))
    if filters.get("team_id"):
        q = q.where(Ticket.assigned_team_id.in_(filters["team_id"]))
    if filters.get("engineer_id"):
        q = q.where(Ticket.assigned_engineer_id.in_(filters["engineer_id"]))
    return q.order_by(Ticket.created_at.desc())


def build(db: Session, name: str, start: datetime, end: datetime, filters: dict | None = None) -> dict:
    filters = filters or {}
    if name not in REPORTS:
        raise ValidationFailedError(f"Unknown report '{name}'")
    return globals()[f"_report_{name}"](db, start, end, filters)


def _report_incidents(db, start, end, filters):
    tickets = db.scalars(_ticket_query(start, end, filters)).unique().all()
    ctx, now = sla_service.SLAContext(db), utcnow()
    rows = []
    for t in tickets:
        sla = sla_service.evaluate(t, now, ctx)
        rows.append({
            "ticket_number": t.ticket_number, "title": t.title, "status": STATUS_LABELS[S(t.status)],
            "priority": t.priority, "category": t.category.name, "department": t.affected_department.name if t.affected_department else "",
            "requester": t.requester.full_name, "engineer": t.assigned_engineer.full_name if t.assigned_engineer else "",
            "team": t.assigned_team.name if t.assigned_team else "", "affected_service": t.affected_service or "",
            "created_at": _fmt(t.created_at), "resolved_at": _fmt(t.resolved_at), "sla_status": sla["status"] or "",
            "resolution_hours": _hours(t.created_at, t.resolved_at), "escalation_level": t.escalation_level,
        })
    by_status = Counter(r["status"] for r in rows)
    return {
        "title": "Incident volume report",
        "summary": {"total": len(rows), "resolved": sum(1 for t in tickets if t.resolved_at),
                    "active": sum(1 for t in tickets if t.status not in (S.RESOLVED.value, S.CLOSED.value)),
                    "escalated": sum(1 for t in tickets if t.escalation_level > 0)},
        "chart": an.volume_series(db, start, end),
        "breakdown": [{"label": k, "value": v} for k, v in by_status.most_common()],
        "columns": list(rows[0].keys()) if rows else ["ticket_number", "title", "status", "priority"],
        "rows": rows,
    }


def _report_sla(db, start, end, filters):
    tickets = db.scalars(_ticket_query(start, end, filters).where(Ticket.resolution_deadline.is_not(None))).unique().all()
    ctx, now = sla_service.SLAContext(db), utcnow()
    rows, per_priority = [], defaultdict(lambda: {"total": 0, "met": 0, "breached": 0, "response_met": 0, "response_total": 0})
    for t in tickets:
        sla = sla_service.evaluate(t, now, ctx)
        bucket = per_priority[t.priority]
        if sla["status"] in ("met", "breached"):
            bucket["total"] += 1
            bucket["met" if sla["status"] == "met" else "breached"] += 1
        if sla["response_status"] in ("met", "breached"):
            bucket["response_total"] += 1
            bucket["response_met"] += 1 if sla["response_status"] == "met" else 0
        rows.append({
            "ticket_number": t.ticket_number, "priority": t.priority, "status": STATUS_LABELS[S(t.status)],
            "policy": sla["policy_name"] or "", "response_deadline": _fmt(t.response_deadline),
            "first_response_at": _fmt(t.first_response_at), "response_sla": sla["response_status"] or "",
            "resolution_deadline": _fmt(t.resolution_deadline), "resolved_at": _fmt(t.resolved_at),
            "resolution_sla": sla["status"] or "", "percent_consumed": sla["percent_consumed"],
        })
    breakdown = []
    for p in Priority:
        b = per_priority[p.value]
        breakdown.append({"label": f"{p.value} {PRIORITY_LABELS[p]}", "priority": p.value, "met": b["met"], "breached": b["breached"],
                          "compliance": an._pct(b["met"], b["total"]),
                          "response_compliance": an._pct(b["response_met"], b["response_total"])})
    total_met = sum(b["met"] for b in per_priority.values())
    total = sum(b["total"] for b in per_priority.values())
    return {
        "title": "SLA compliance report",
        "summary": {"evaluated": total, "met": total_met, "breached": total - total_met, "compliance": an._pct(total_met, total)},
        "chart": an.sla_compliance_trend(db, start, end), "breakdown": breakdown,
        "columns": list(rows[0].keys()) if rows else ["ticket_number", "priority", "resolution_sla"], "rows": rows,
    }


def _report_engineers(db, start, end, filters):
    data = an.engineer_workload(db, start, end, engineer_ids=filters.get("engineer_id"))
    rows = [{"engineer": d["engineer"]["full_name"], "email": d["engineer"]["email"], "active": d["active"],
             "p1": d["by_priority"]["P1"], "p2": d["by_priority"]["P2"], "p3": d["by_priority"]["P3"], "p4": d["by_priority"]["P4"],
             "resolved": d["resolved"], "avg_resolution_hours": d["avg_resolution_hours"], "sla_compliance": d["sla_compliance"],
             "at_risk": d["at_risk"], "breached": d["breached"], "csat": d["csat"]} for d in data]
    return {
        "title": "Engineer performance report",
        "summary": {"engineers": len(rows), "resolved": sum(r["resolved"] for r in rows), "active": sum(r["active"] for r in rows)},
        "chart": [{"label": r["engineer"], "active": r["active"], "resolved": r["resolved"]} for r in rows],
        "breakdown": [], "columns": list(rows[0].keys()) if rows else ["engineer"], "rows": rows,
    }


def _report_departments(db, start, end, filters):
    tickets = db.scalars(_ticket_query(start, end, filters)).unique().all()
    deps = {d.id: d.name for d in db.scalars(select(Department))}
    grouped = defaultdict(list)
    for t in tickets:
        grouped[t.affected_department_id].append(t)
    rows = []
    for dep_id, items in sorted(grouped.items(), key=lambda kv: -len(kv[1])):
        res = [t for t in items if t.resolved_at]
        rows.append({"department": deps.get(dep_id, "Unspecified"), "total": len(items),
                     "active": sum(1 for t in items if t.status not in (S.RESOLVED.value, S.CLOSED.value)),
                     "resolved": len(res), "critical": sum(1 for t in items if t.priority == "P1"),
                     "avg_resolution_hours": round(mean(_hours(t.created_at, t.resolved_at) for t in res), 2) if res else None})
    return {"title": "Department ticket report", "summary": {"departments": len(rows), "tickets": len(tickets)},
            "chart": [{"label": r["department"], "value": r["total"]} for r in rows], "breakdown": [],
            "columns": list(rows[0].keys()) if rows else ["department", "total"], "rows": rows}


def _report_priority(db, start, end, filters):
    tickets = db.scalars(_ticket_query(start, end, filters)).unique().all()
    rows = []
    for p in Priority:
        items = [t for t in tickets if t.priority == p.value]
        res = [t for t in items if t.resolved_at]
        with_dl = [t for t in res if t.resolution_deadline]
        rows.append({"priority": p.value, "label": PRIORITY_LABELS[p], "total": len(items), "resolved": len(res),
                     "overridden": sum(1 for t in items if t.priority_overridden),
                     "avg_resolution_hours": round(mean(_hours(t.created_at, t.resolved_at) for t in res), 2) if res else None,
                     "sla_compliance": an._pct(sum(1 for t in with_dl if t.resolved_at <= t.resolution_deadline), len(with_dl))})
    return {"title": "Priority distribution report", "summary": {"tickets": len(tickets)},
            "chart": [{"label": f"{r['priority']} {r['label']}", "value": r["total"], "key": r["priority"]} for r in rows],
            "breakdown": [], "columns": list(rows[0].keys()), "rows": rows}


_BUCKETS = [("< 4h", 4), ("4–8h", 8), ("8–24h", 24), ("1–3d", 72), ("> 3d", float("inf"))]


def _report_resolution(db, start, end, filters):
    tickets = db.scalars(_ticket_query(start, end, filters).where(Ticket.resolved_at.is_not(None))).unique().all()
    rows, dist = [], {p.value: Counter() for p in Priority}
    for t in tickets:
        h = _hours(t.created_at, t.resolved_at)
        label = next(lbl for lbl, limit in _BUCKETS if h < limit)
        dist[t.priority][label] += 1
        rows.append({"ticket_number": t.ticket_number, "priority": t.priority, "category": t.category.name,
                     "engineer": t.assigned_engineer.full_name if t.assigned_engineer else "",
                     "created_at": _fmt(t.created_at), "resolved_at": _fmt(t.resolved_at), "resolution_hours": h,
                     "bucket": label})
    chart = [{"label": lbl, **{p.value: dist[p.value][lbl] for p in Priority}} for lbl, _ in _BUCKETS]
    hours = [r["resolution_hours"] for r in rows]
    return {"title": "Resolution time report",
            "summary": {"resolved": len(rows), "avg_hours": round(mean(hours), 2) if hours else None,
                        "median_hours": sorted(hours)[len(hours) // 2] if hours else None},
            "chart": chart, "breakdown": [],
            "columns": list(rows[0].keys()) if rows else ["ticket_number", "resolution_hours"], "rows": rows}


def _report_recurring(db, start, end, filters):
    clusters = db.scalars(select(RecurringIncident).where(RecurringIncident.last_detected_at >= start)
                          .order_by(RecurringIncident.occurrence_count.desc())).unique().all()
    rows = []
    for c in clusters:
        numbers = db.scalars(select(Ticket.ticket_number).join(RecurringIncidentTicket, RecurringIncidentTicket.ticket_id == Ticket.id)
                             .where(RecurringIncidentTicket.recurring_incident_id == c.id).order_by(Ticket.created_at)).all()
        rows.append({"id": c.id, "title": c.title, "category": c.category.name if c.category else "",
                     "affected_service": c.affected_service or "", "occurrences": c.occurrence_count, "status": c.status,
                     "first_detected": _fmt(c.first_detected_at), "last_detected": _fmt(c.last_detected_at),
                     "tickets": " ".join(numbers)})
    services = Counter()
    for r in rows:
        if r["affected_service"]:
            services[r["affected_service"]] += r["occurrences"]
    return {"title": "Recurring incidents report",
            "summary": {"patterns": len(rows), "linked_tickets": sum(r["occurrences"] for r in rows)},
            "chart": [{"label": k, "value": v} for k, v in services.most_common(8)], "breakdown": [],
            "columns": list(rows[0].keys()) if rows else ["title", "occurrences"], "rows": rows}


def to_csv(report: dict) -> str:
    buf = io.StringIO()
    writer = csv.DictWriter(buf, fieldnames=report["columns"], extrasaction="ignore")
    writer.writeheader()
    for row in report["rows"]:
        # Neutralise spreadsheet formula injection.
        writer.writerow({k: (f"'{v}" if isinstance(v, str) and v[:1] in ("=", "+", "-", "@") else v) for k, v in row.items()})
    return buf.getvalue()
