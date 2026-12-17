from datetime import date, datetime

from sqlalchemy import JSON, Boolean, Date, ForeignKey, Integer, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database.connection import Base
from app.database.types import UTCDateTime, utcnow


class BusinessCalendar(Base):
    """configuration: {"mode": "business"|"24x7", "work_days": [0..6], "start": "09:00", "end": "18:00"}"""

    __tablename__ = "business_calendars"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(100), unique=True)
    timezone: Mapped[str] = mapped_column(String(64), default="UTC")
    configuration: Mapped[dict] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)

    holidays: Mapped[list["BusinessHoliday"]] = relationship(
        lazy="selectin", cascade="all, delete-orphan", order_by="BusinessHoliday.holiday_date"
    )


class BusinessHoliday(Base):
    __tablename__ = "business_holidays"
    __table_args__ = (UniqueConstraint("calendar_id", "holiday_date"),)
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    calendar_id: Mapped[int] = mapped_column(ForeignKey("business_calendars.id", ondelete="CASCADE"), index=True)
    holiday_date: Mapped[date] = mapped_column(Date)
    description: Mapped[str | None] = mapped_column(String(150))


class SLAPolicy(Base):
    __tablename__ = "sla_policies"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(100))
    priority: Mapped[str] = mapped_column(String(4), index=True)
    response_time_minutes: Mapped[int] = mapped_column(Integer)
    resolution_time_minutes: Mapped[int] = mapped_column(Integer)
    business_calendar_id: Mapped[int] = mapped_column(ForeignKey("business_calendars.id"), index=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)

    calendar: Mapped[BusinessCalendar] = relationship(lazy="joined")


class EscalationRule(Base):
    __tablename__ = "escalation_rules"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(100))
    priority: Mapped[str | None] = mapped_column(String(4))  # None = all priorities
    sla_type: Mapped[str] = mapped_column(String(20), default="resolution")
    threshold_percentage: Mapped[int] = mapped_column(Integer)
    target_role: Mapped[str] = mapped_column(String(20))  # engineer | team_lead | manager
    mark_escalated: Mapped[bool] = mapped_column(Boolean, default=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


class EscalationEvent(Base):
    """Escalation history. Unique per (ticket, rule, sla_cycle) so rules fire once per SLA cycle."""

    __tablename__ = "escalation_events"
    __table_args__ = (UniqueConstraint("ticket_id", "rule_key", "sla_cycle"),)
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    ticket_id: Mapped[int] = mapped_column(ForeignKey("tickets.id", ondelete="CASCADE"), index=True)
    rule_key: Mapped[str] = mapped_column(String(50))  # e.g. "esc:3", "auto:2", "manual:<uuid>"
    escalation_rule_id: Mapped[int | None] = mapped_column(ForeignKey("escalation_rules.id", ondelete="SET NULL"))
    automation_rule_id: Mapped[int | None] = mapped_column(ForeignKey("automation_rules.id", ondelete="SET NULL"))
    kind: Mapped[str] = mapped_column(String(30))  # warning | notify | escalation
    level: Mapped[int] = mapped_column(Integer, default=0)
    reason: Mapped[str] = mapped_column(String(500))
    triggered_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    assignee_at_time_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    sla_cycle: Mapped[int] = mapped_column(Integer, default=1)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, index=True)

    triggered_by: Mapped["User | None"] = relationship("User", foreign_keys=[triggered_by_id], lazy="joined")  # noqa: F821
    assignee_at_time: Mapped["User | None"] = relationship("User", foreign_keys=[assignee_at_time_id], lazy="joined")  # noqa: F821
