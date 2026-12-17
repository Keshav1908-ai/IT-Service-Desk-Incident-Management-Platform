from datetime import date, datetime
from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator

from app.core.enums import AutomationTrigger, EscalationTarget, Priority, SLAType
from app.schemas.common import ORMModel, SubcategoryOut, TeamBrief, UserBrief


# ---- Teams ---------------------------------------------------------------------------
class TeamOut(ORMModel):
    id: int
    name: str
    description: str | None = None
    is_active: bool
    team_lead: UserBrief | None = None
    members: list[UserBrief] = []
    active_ticket_count: int = 0
    category_names: list[str] = []


class TeamCreate(BaseModel):
    name: str = Field(min_length=2, max_length=100)
    description: str | None = Field(default=None, max_length=255)
    team_lead_id: int | None = None
    member_ids: list[int] = []
    is_active: bool = True


class TeamUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=100)
    description: str | None = Field(default=None, max_length=255)
    team_lead_id: int | None = None
    member_ids: list[int] | None = None
    is_active: bool | None = None


# ---- Categories ----------------------------------------------------------------------
class CategoryOut(ORMModel):
    id: int
    name: str
    description: str | None = None
    icon: str | None = None
    color: str | None = None
    is_active: bool
    default_team: TeamBrief | None = None
    subcategories: list[SubcategoryOut] = []
    ticket_count: int = 0


class CategoryCreate(BaseModel):
    name: str = Field(min_length=2, max_length=100)
    description: str | None = Field(default=None, max_length=255)
    icon: str | None = Field(default=None, max_length=50)
    color: str | None = Field(default=None, max_length=20)
    default_team_id: int | None = None
    is_active: bool = True
    subcategories: list[str] = []


class CategoryUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=100)
    description: str | None = Field(default=None, max_length=255)
    icon: str | None = Field(default=None, max_length=50)
    color: str | None = Field(default=None, max_length=20)
    default_team_id: int | None = None
    is_active: bool | None = None
    subcategories: list[str] | None = None


# ---- SLA -----------------------------------------------------------------------------
class CalendarConfig(BaseModel):
    mode: Literal["business", "24x7"] = "business"
    work_days: list[int] = Field(default_factory=lambda: [0, 1, 2, 3, 4])
    start: str = "09:00"
    end: str = "18:00"

    @field_validator("work_days")
    @classmethod
    def _days(cls, v):
        if any(d < 0 or d > 6 for d in v):
            raise ValueError("work_days must be 0 (Mon) .. 6 (Sun)")
        return sorted(set(v))

    @field_validator("start", "end")
    @classmethod
    def _time(cls, v):
        from datetime import time
        time.fromisoformat(v)
        return v


class HolidayOut(ORMModel):
    id: int
    holiday_date: date
    description: str | None = None


class CalendarOut(ORMModel):
    id: int
    name: str
    timezone: str
    configuration: dict
    holidays: list[HolidayOut] = []


class CalendarUpsert(BaseModel):
    name: str = Field(min_length=2, max_length=100)
    timezone: str = "UTC"
    configuration: CalendarConfig

    @field_validator("timezone")
    @classmethod
    def _tz(cls, v):
        from zoneinfo import ZoneInfo
        try:
            ZoneInfo(v)
        except Exception as exc:
            raise ValueError("Unknown timezone") from exc
        return v


class HolidayCreate(BaseModel):
    holiday_date: date
    description: str | None = Field(default=None, max_length=150)


class SLAPolicyOut(ORMModel):
    id: int
    name: str
    priority: str
    response_time_minutes: int
    resolution_time_minutes: int
    business_calendar_id: int
    calendar: CalendarOut
    is_active: bool
    updated_at: datetime


class SLAPolicyCreate(BaseModel):
    name: str = Field(min_length=2, max_length=100)
    priority: Priority
    response_time_minutes: int = Field(ge=1, le=60 * 24 * 60)
    resolution_time_minutes: int = Field(ge=1, le=60 * 24 * 365)
    business_calendar_id: int
    is_active: bool = True


class SLAPolicyUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=100)
    response_time_minutes: int | None = Field(default=None, ge=1, le=60 * 24 * 60)
    resolution_time_minutes: int | None = Field(default=None, ge=1, le=60 * 24 * 365)
    business_calendar_id: int | None = None
    is_active: bool | None = None
    recalculate_open_tickets: bool = False


class EscalationRuleOut(ORMModel):
    id: int
    name: str
    priority: str | None = None
    sla_type: str
    threshold_percentage: int
    target_role: str
    mark_escalated: bool
    is_active: bool


class EscalationRuleUpsert(BaseModel):
    name: str = Field(min_length=2, max_length=100)
    priority: Priority | None = None
    sla_type: SLAType = SLAType.RESOLUTION
    threshold_percentage: int = Field(ge=1, le=500)
    target_role: EscalationTarget
    mark_escalated: bool = False
    is_active: bool = True


# ---- Automation ----------------------------------------------------------------------
class AutomationRuleOut(ORMModel):
    id: int
    name: str
    description: str | None = None
    trigger_type: str
    conditions: dict
    actions: dict
    is_active: bool
    updated_at: datetime


class AutomationRuleUpsert(BaseModel):
    name: str = Field(min_length=2, max_length=100)
    description: str | None = Field(default=None, max_length=500)
    trigger_type: AutomationTrigger
    conditions: dict[str, Any] = {}
    actions: dict[str, Any] = {}
    is_active: bool = True


class SettingsUpdate(BaseModel):
    values: dict[str, Any]


# ---- Audit / notifications -----------------------------------------------------------
class AuditLogOut(ORMModel):
    id: int
    action: str
    entity_type: str
    entity_id: str | None = None
    ticket_id: int | None = None
    old_value: dict | None = None
    new_value: dict | None = None
    meta: dict | None = None
    ip_address: str | None = None
    created_at: datetime
    user: UserBrief | None = None


class NotificationOut(ORMModel):
    id: int
    title: str
    message: str
    notification_type: str
    related_ticket_id: int | None = None
    is_read: bool
    created_at: datetime


class RecurringIncidentOut(ORMModel):
    id: int
    title: str
    category_id: int | None = None
    category_name: str | None = None
    affected_service: str | None = None
    keywords: list | None = None
    occurrence_count: int
    status: str
    notes: str | None = None
    first_detected_at: datetime
    last_detected_at: datetime
    open_ticket_count: int = 0


class RecurringIncidentUpdate(BaseModel):
    status: Literal["active", "investigating", "resolved"] | None = None
    notes: str | None = Field(default=None, max_length=5000)
    title: str | None = Field(default=None, min_length=3, max_length=200)
