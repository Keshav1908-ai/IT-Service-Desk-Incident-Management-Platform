"""Import every model so that ``Base.metadata`` is complete (used by Alembic and tests)."""
from app.models.user import Department, Permission, RefreshToken, Role, RolePermission, User  # noqa: F401
from app.models.team import EngineerSkill, SupportTeam, TeamMember  # noqa: F401
from app.models.category import Category, Subcategory  # noqa: F401
from app.models.sla import BusinessCalendar, BusinessHoliday, EscalationEvent, EscalationRule, SLAPolicy  # noqa: F401
from app.models.ticket import Ticket, TicketActivity, TicketAttachment, TicketComment, TicketSequence  # noqa: F401
from app.models.misc import (  # noqa: F401
    AuditLog,
    AutomationRule,
    Notification,
    RecurringIncident,
    RecurringIncidentTicket,
    SystemSetting,
)
