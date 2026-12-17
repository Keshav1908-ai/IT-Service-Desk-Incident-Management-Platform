from fastapi import APIRouter, Depends, Query
from fastapi.responses import Response
from sqlalchemy.orm import Session

from app.api.deps import DateRange, csv_int_param, csv_param, require
from app.core.permissions import P
from app.database.connection import get_db
from app.models import User
from app.services import audit_service, report_service

router = APIRouter(prefix="/reports", tags=["Reports"])
_reports = require(P.REPORTS_VIEW)


class ReportFilters:
    def __init__(self, priority: str | None = None, status: str | None = None, category_id: str | None = None,
                 department_id: str | None = None, team_id: str | None = None, engineer_id: str | None = None):
        self.values = {"priority": csv_param(priority), "status": csv_param(status),
                       "category_id": csv_int_param(category_id), "department_id": csv_int_param(department_id),
                       "team_id": csv_int_param(team_id), "engineer_id": csv_int_param(engineer_id)}


def _route(name: str, summary: str):
    def handler(dr: DateRange = Depends(), f: ReportFilters = Depends(), _: User = Depends(_reports),
                db: Session = Depends(get_db)):
        return report_service.build(db, name, dr.start, dr.end, f.values)
    router.add_api_route(f"/{name}", handler, methods=["GET"], summary=summary, name=f"report_{name}")


_route("incidents", "Incident volume report")
_route("sla", "SLA compliance report")
_route("engineers", "Engineer performance report")
_route("departments", "Department-wise ticket report")
_route("priority", "Priority distribution report")
_route("resolution", "Resolution time report")
_route("recurring", "Recurring incidents report")


@router.get("/export", summary="Export a filtered report as CSV")
def export(report: str = Query(..., pattern="^(" + "|".join(report_service.REPORTS) + ")$"),
           dr: DateRange = Depends(), f: ReportFilters = Depends(), user: User = Depends(_reports),
           db: Session = Depends(get_db)):
    data = report_service.build(db, report, dr.start, dr.end, f.values)
    audit_service.record_audit(db, user.id, "report.exported", "report", report,
                               meta={"rows": len(data["rows"]), "range": dr.range})
    db.commit()
    filename = f"{report}-report-{dr.start:%Y%m%d}-{dr.end:%Y%m%d}.csv"
    return Response(content="﻿" + report_service.to_csv(data), media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="{filename}"'})
