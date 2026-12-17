from datetime import datetime

from pydantic import BaseModel, Field, field_validator

from app.core.enums import ContactMethod, Level, Priority, TicketStatus
from app.schemas.common import CategoryBrief, DepartmentOut, ORMModel, SubcategoryOut, TeamBrief, UserBrief


class TicketCreate(BaseModel):
    title: str = Field(min_length=5, max_length=200)
    description: str = Field(min_length=10, max_length=20000)
    category_id: int
    subcategory_id: int | None = None
    impact: Level
    urgency: Level
    affected_department_id: int | None = None
    affected_service: str | None = Field(default=None, max_length=150)
    contact_method: ContactMethod = ContactMethod.EMAIL
    contact_details: str | None = Field(default=None, max_length=255)
    requester_id: int | None = Field(default=None, description="Log on behalf of another user (staff only)")

    @field_validator("title", "description")
    @classmethod
    def _strip(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("Must not be blank")
        return v


class TicketUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=5, max_length=200)
    description: str | None = Field(default=None, min_length=10, max_length=20000)
    category_id: int | None = None
    subcategory_id: int | None = None
    impact: Level | None = None
    urgency: Level | None = None
    affected_department_id: int | None = None
    affected_service: str | None = Field(default=None, max_length=150)
    contact_method: ContactMethod | None = None
    contact_details: str | None = Field(default=None, max_length=255)


class AssignRequest(BaseModel):
    engineer_id: int | None = Field(default=None, description="Omit to self-assign")
    team_id: int | None = None
    reason: str | None = Field(default=None, max_length=500)


class StatusChangeRequest(BaseModel):
    status: TicketStatus
    reason: str | None = Field(default=None, max_length=500)
    resolution_notes: str | None = Field(default=None, max_length=10000)
    engineer_id: int | None = None


class ReasonRequest(BaseModel):
    reason: str = Field(min_length=3, max_length=500)


class OptionalReason(BaseModel):
    reason: str | None = Field(default=None, max_length=500)


class ResolveRequest(BaseModel):
    resolution_notes: str = Field(min_length=10, max_length=10000)
    resolution_code: str | None = Field(default=None, max_length=50)


class PriorityOverrideRequest(BaseModel):
    priority: Priority
    reason: str = Field(min_length=5, max_length=500)


class RatingRequest(BaseModel):
    rating: int = Field(ge=1, le=5)
    comment: str | None = Field(default=None, max_length=1000)


class BulkAssignRequest(BaseModel):
    ticket_ids: list[int] = Field(min_length=1, max_length=200)
    engineer_id: int
    reason: str | None = Field(default=None, max_length=500)


class BulkPriorityRequest(BaseModel):
    ticket_ids: list[int] = Field(min_length=1, max_length=200)
    priority: Priority
    reason: str = Field(min_length=5, max_length=500)


class BulkResult(BaseModel):
    updated: list[int]
    failed: list[dict]


class SLAInfo(BaseModel):
    status: str | None = None
    percent_consumed: float | None = None
    remaining_seconds: int | None = None
    is_paused: bool = False
    response_status: str | None = None
    response_remaining_seconds: int | None = None
    policy_name: str | None = None


class RecurringBrief(BaseModel):
    id: int
    title: str
    occurrence_count: int


class TicketListItem(ORMModel):
    id: int
    ticket_number: str
    title: str
    status: str
    priority: str
    calculated_priority: str
    priority_overridden: bool
    impact: str
    urgency: str
    category: CategoryBrief
    requester: UserBrief
    assigned_engineer: UserBrief | None = None
    assigned_team: TeamBrief | None = None
    affected_department: DepartmentOut | None = None
    affected_service: str | None = None
    escalation_level: int
    reopen_count: int
    created_at: datetime
    updated_at: datetime
    response_deadline: datetime | None = None
    resolution_deadline: datetime | None = None
    resolved_at: datetime | None = None
    sla: SLAInfo
    recurring: RecurringBrief | None = None
    comment_count: int = 0
    allowed_transitions: list[str] = []


class TicketDetail(TicketListItem):
    description: str
    subcategory: SubcategoryOut | None = None
    contact_method: str
    contact_details: str | None = None
    pending_reason: str | None = None
    resolution_notes: str | None = None
    resolution_code: str | None = None
    satisfaction_rating: int | None = None
    satisfaction_comment: str | None = None
    acknowledged_at: datetime | None = None
    first_response_at: datetime | None = None
    closed_at: datetime | None = None
    sla_started_at: datetime | None = None
    sla_cycle: int = 1
    attachment_count: int = 0
    available_actions: list[str] = []


class AttachmentOut(ORMModel):
    id: int
    ticket_id: int
    comment_id: int | None = None
    file_name: str
    file_type: str
    file_size: int
    is_internal: bool
    created_at: datetime
    uploader: UserBrief


class CommentCreate(BaseModel):
    content: str = Field(min_length=1, max_length=20000)
    is_internal: bool = False

    @field_validator("content")
    @classmethod
    def _strip(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("Comment must not be blank")
        return v.strip()


class CommentOut(ORMModel):
    id: int
    ticket_id: int
    content: str
    is_internal: bool
    created_at: datetime
    author: UserBrief
    author_is_staff: bool = False
    attachments: list[AttachmentOut] = []


class ActivityOut(ORMModel):
    id: int
    action: str
    old_value: str | None = None
    new_value: str | None = None
    meta: dict | None = None
    is_internal: bool
    created_at: datetime
    user: UserBrief | None = None


class EscalationEventOut(ORMModel):
    id: int
    kind: str
    level: int
    reason: str
    rule_key: str
    sla_cycle: int
    created_at: datetime
    triggered_by: UserBrief | None = None
    assignee_at_time: UserBrief | None = None
