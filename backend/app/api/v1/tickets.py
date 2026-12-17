from datetime import date, datetime, time, timezone

from fastapi import APIRouter, Depends, File, Form, Query, UploadFile
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from app.api.deps import Pagination, csv_int_param, csv_param, get_current_user, require
from app.core.enums import TicketStatus
from app.core.permissions import P
from app.database.connection import get_db
from app.models import User
from app.schemas.common import Message, Page, make_page
from app.schemas.ticket import (
    ActivityOut,
    AssignRequest,
    AttachmentOut,
    BulkAssignRequest,
    BulkPriorityRequest,
    BulkResult,
    CommentCreate,
    CommentOut,
    EscalationEventOut,
    OptionalReason,
    PriorityOverrideRequest,
    RatingRequest,
    ReasonRequest,
    ResolveRequest,
    StatusChangeRequest,
    TicketCreate,
    TicketDetail,
    TicketListItem,
    TicketUpdate,
)
from app.services import priority_service, ticket_service as ts

router = APIRouter(prefix="/tickets", tags=["Tickets"])


def _detail(db: Session, user: User, ticket) -> dict:
    db.refresh(ticket)
    return ts.serialize_many(db, user, [ticket], detail=True)[0]


@router.get("/priority-matrix", summary="Impact x Urgency priority matrix")
def priority_matrix(_: User = Depends(get_current_user)):
    return priority_service.matrix_as_list()


@router.get("", response_model=Page[TicketListItem], summary="List tickets visible to the current user")
def list_tickets(
    q: str | None = Query(None, description="Search ticket number, title or affected service"),
    status: str | None = Query(None, description="Comma-separated statuses"),
    priority: str | None = Query(None, description="Comma-separated priorities (P1..P4)"),
    category_id: str | None = None,
    department_id: str | None = None,
    team_id: str | None = None,
    assignee: str | None = Query(None, description="'me', 'unassigned' or comma-separated user ids"),
    requester: str | None = Query(None, description="'me' to list own requests"),
    created_from: date | None = None,
    created_to: date | None = None,
    escalated: bool = False,
    active_only: bool = False,
    breached: bool = False,
    recurring: bool = False,
    sort: str = Query("-updated_at", description="updated_at | created_at | resolution_deadline | priority | ticket_number | status; '-' = desc"),
    pg: Pagination = Depends(),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    filters = {
        "q": q, "status": csv_param(status), "priority": csv_param(priority), "category_id": csv_int_param(category_id),
        "department_id": csv_int_param(department_id), "team_id": csv_int_param(team_id), "assignee": assignee,
        "requester": requester, "escalated": escalated, "active_only": active_only, "breached": breached,
        "recurring": recurring,
        "created_from": datetime.combine(created_from, time.min, tzinfo=timezone.utc) if created_from else None,
        "created_to": datetime.combine(created_to, time.max, tzinfo=timezone.utc) if created_to else None,
    }
    items, total = ts.list_tickets(db, user, filters, pg.page, pg.page_size, sort)
    return make_page(ts.serialize_many(db, user, items), total, pg.page, pg.page_size)


@router.post("", response_model=TicketDetail, status_code=201, summary="Create a ticket / report an incident")
def create_ticket(body: TicketCreate, user: User = Depends(require(P.TICKETS_CREATE)), db: Session = Depends(get_db)):
    return _detail(db, user, ts.create_ticket(db, user, body))


@router.post("/bulk/assign", response_model=BulkResult, summary="Bulk assign tickets")
def bulk_assign(body: BulkAssignRequest, user: User = Depends(require(P.TICKETS_BULK_UPDATE)), db: Session = Depends(get_db)):
    return ts.bulk_assign(db, user, body.ticket_ids, body.engineer_id, body.reason)


@router.post("/bulk/priority", response_model=BulkResult, summary="Bulk update ticket priority")
def bulk_priority(body: BulkPriorityRequest, user: User = Depends(require(P.TICKETS_BULK_UPDATE)), db: Session = Depends(get_db)):
    return ts.bulk_priority(db, user, body.ticket_ids, body.priority.value, body.reason)


@router.get("/{ticket_id}", response_model=TicketDetail, summary="Ticket details incl. SLA and available actions")
def get_ticket(ticket_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return ts.serialize_many(db, user, [ts.get_visible_ticket(db, user, ticket_id)], detail=True)[0]


@router.put("/{ticket_id}", response_model=TicketDetail, summary="Edit ticket details")
def update_ticket(ticket_id: int, body: TicketUpdate, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    ticket = ts.get_visible_ticket(db, user, ticket_id)
    return _detail(db, user, ts.update_ticket(db, user, ticket, body))


@router.delete("/{ticket_id}", response_model=Message, summary="Delete a ticket (administrators)")
def delete_ticket(ticket_id: int, user: User = Depends(require(P.TICKETS_DELETE)), db: Session = Depends(get_db)):
    ts.delete_ticket(db, user, ts.get_ticket(db, ticket_id))
    return {"message": "Ticket deleted"}


@router.post("/{ticket_id}/assign", response_model=TicketDetail, summary="Assign / reassign (omit engineer_id to self-assign)")
def assign(ticket_id: int, body: AssignRequest, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    ticket = ts.get_visible_ticket(db, user, ticket_id)
    return _detail(db, user, ts.assign(db, user, ticket, body.engineer_id, body.team_id, body.reason))


@router.post("/{ticket_id}/reject", response_model=TicketDetail, summary="Decline an assignment (returns it to the queue)")
def reject(ticket_id: int, body: ReasonRequest, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    ticket = ts.get_visible_ticket(db, user, ticket_id)
    ts.reject_assignment(db, user, ticket, body.reason)
    return _detail(db, user, ticket)


@router.post("/{ticket_id}/acknowledge", response_model=TicketDetail, summary="Acknowledge / accept a ticket")
def acknowledge(ticket_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    ticket = ts.get_visible_ticket(db, user, ticket_id)
    return _detail(db, user, ts.acknowledge(db, user, ticket))


@router.post("/{ticket_id}/status", response_model=TicketDetail, summary="Change status (validated against the transition ruleset)")
def change_status(ticket_id: int, body: StatusChangeRequest, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    ticket = ts.get_visible_ticket(db, user, ticket_id)
    return _detail(db, user, ts.change_status(db, user, ticket, body))


@router.post("/{ticket_id}/start", response_model=TicketDetail, summary="Start investigation (In Progress)")
def start(ticket_id: int, body: OptionalReason | None = None, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    ticket = ts.get_visible_ticket(db, user, ticket_id)
    return _detail(db, user, ts.start_progress(db, user, ticket, body.reason if body else None))


@router.post("/{ticket_id}/escalate", response_model=TicketDetail, summary="Escalate a ticket")
def escalate(ticket_id: int, body: ReasonRequest, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    ticket = ts.get_visible_ticket(db, user, ticket_id)
    return _detail(db, user, ts.escalate(db, user, ticket, body.reason))


@router.post("/{ticket_id}/resolve", response_model=TicketDetail, summary="Resolve with resolution notes")
def resolve(ticket_id: int, body: ResolveRequest, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    ticket = ts.get_visible_ticket(db, user, ticket_id)
    return _detail(db, user, ts.resolve(db, user, ticket, body.resolution_notes, body.resolution_code))


@router.post("/{ticket_id}/close", response_model=TicketDetail, summary="Close a resolved ticket")
def close(ticket_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    ticket = ts.get_visible_ticket(db, user, ticket_id)
    return _detail(db, user, ts.close(db, user, ticket))


@router.post("/{ticket_id}/reopen", response_model=TicketDetail, summary="Reopen a resolved/closed ticket")
def reopen(ticket_id: int, body: ReasonRequest, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    ticket = ts.get_visible_ticket(db, user, ticket_id)
    return _detail(db, user, ts.reopen(db, user, ticket, body.reason))


@router.post("/{ticket_id}/priority", response_model=TicketDetail, summary="Override the calculated priority (audited)")
def override_priority(ticket_id: int, body: PriorityOverrideRequest, user: User = Depends(get_current_user),
                      db: Session = Depends(get_db)):
    ticket = ts.get_visible_ticket(db, user, ticket_id)
    return _detail(db, user, ts.override_priority(db, user, ticket, body.priority.value, body.reason))


@router.post("/{ticket_id}/rating", response_model=TicketDetail, summary="Rate the support experience")
def rate(ticket_id: int, body: RatingRequest, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    ticket = ts.get_visible_ticket(db, user, ticket_id)
    return _detail(db, user, ts.rate(db, user, ticket, body.rating, body.comment))


@router.get("/{ticket_id}/comments", response_model=list[CommentOut], summary="Conversation (internal notes only for staff)")
def list_comments(ticket_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    ticket = ts.get_visible_ticket(db, user, ticket_id)
    return [ts.serialize_comment(c, user) for c in ts.list_comments(db, user, ticket)]


@router.post("/{ticket_id}/comments", response_model=CommentOut, status_code=201, summary="Add a comment or internal note")
def add_comment(ticket_id: int, body: CommentCreate, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    ticket = ts.get_visible_ticket(db, user, ticket_id)
    comment = ts.add_comment(db, user, ticket, body.content, body.is_internal)
    db.refresh(comment)
    return ts.serialize_comment(comment, user)


@router.get("/{ticket_id}/activity", response_model=list[ActivityOut], summary="Activity timeline")
def activity(ticket_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return ts.list_activity(db, user, ts.get_visible_ticket(db, user, ticket_id))


@router.get("/{ticket_id}/escalations", response_model=list[EscalationEventOut], summary="Escalation history")
def escalations(ticket_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return ts.list_escalations(db, ts.get_visible_ticket(db, user, ticket_id))


@router.get("/{ticket_id}/attachments", response_model=list[AttachmentOut], summary="List attachments")
def list_attachments(ticket_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return ts.list_attachments(db, user, ts.get_visible_ticket(db, user, ticket_id))


@router.post("/{ticket_id}/attachments", response_model=AttachmentOut, status_code=201, summary="Upload an attachment")
async def upload_attachment(ticket_id: int, file: UploadFile = File(...), is_internal: bool = Form(False),
                            comment_id: int | None = Form(None), user: User = Depends(get_current_user),
                            db: Session = Depends(get_db)):
    ticket = ts.get_visible_ticket(db, user, ticket_id)
    return await ts.save_attachment(db, user, ticket, file, is_internal, comment_id)


attachments_router = APIRouter(prefix="/attachments", tags=["Tickets"])


@attachments_router.get("/{attachment_id}/download", summary="Download an attachment (authorization enforced)")
def download(attachment_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    att, path = ts.get_attachment_for_download(db, user, attachment_id)
    return FileResponse(path, media_type=att.file_type, filename=att.file_name,
                        headers={"X-Content-Type-Options": "nosniff"})


_ = TicketStatus
