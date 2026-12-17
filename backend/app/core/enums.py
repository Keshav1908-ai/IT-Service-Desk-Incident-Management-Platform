"""Domain enumerations. Values are stored as plain strings in the database."""
from enum import Enum


class StrEnum(str, Enum):
    def __str__(self) -> str:  # pragma: no cover - trivial
        return self.value


class RoleName(StrEnum):
    ADMIN = "admin"
    MANAGER = "manager"
    ENGINEER = "engineer"
    EMPLOYEE = "employee"


class Level(StrEnum):
    HIGH = "high"
    MEDIUM = "medium"
    LOW = "low"


class Priority(StrEnum):
    P1 = "P1"
    P2 = "P2"
    P3 = "P3"
    P4 = "P4"


PRIORITY_LABELS = {
    Priority.P1: "Critical",
    Priority.P2: "High",
    Priority.P3: "Medium",
    Priority.P4: "Low",
}


class TicketStatus(StrEnum):
    OPEN = "open"
    ACKNOWLEDGED = "acknowledged"
    ASSIGNED = "assigned"
    IN_PROGRESS = "in_progress"
    PENDING_REQUESTER = "pending_requester"
    PENDING_EXTERNAL = "pending_external"
    ESCALATED = "escalated"
    RESOLVED = "resolved"
    CLOSED = "closed"
    REOPENED = "reopened"


STATUS_LABELS = {
    TicketStatus.OPEN: "Open",
    TicketStatus.ACKNOWLEDGED: "Acknowledged",
    TicketStatus.ASSIGNED: "Assigned",
    TicketStatus.IN_PROGRESS: "In progress",
    TicketStatus.PENDING_REQUESTER: "Pending requester",
    TicketStatus.PENDING_EXTERNAL: "Pending external",
    TicketStatus.ESCALATED: "Escalated",
    TicketStatus.RESOLVED: "Resolved",
    TicketStatus.CLOSED: "Closed",
    TicketStatus.REOPENED: "Reopened",
}

TERMINAL_STATUSES = {TicketStatus.RESOLVED, TicketStatus.CLOSED}
ACTIVE_STATUSES = [s for s in TicketStatus if s not in TERMINAL_STATUSES]
PENDING_STATUSES = {TicketStatus.PENDING_REQUESTER, TicketStatus.PENDING_EXTERNAL}


class SLAStatus(StrEnum):
    ON_TRACK = "on_track"
    APPROACHING = "approaching"
    AT_RISK = "at_risk"
    BREACHED = "breached"
    MET = "met"
    PAUSED = "paused"


class ContactMethod(StrEnum):
    EMAIL = "email"
    PHONE = "phone"
    CHAT = "chat"
    IN_PERSON = "in_person"


class NotificationType(StrEnum):
    TICKET_CREATED = "ticket_created"
    TICKET_ASSIGNED = "ticket_assigned"
    TICKET_REASSIGNED = "ticket_reassigned"
    COMMENT = "comment"
    STATUS_CHANGED = "status_changed"
    SLA_WARNING = "sla_warning"
    SLA_BREACH = "sla_breach"
    ESCALATION = "escalation"
    RESOLVED = "resolved"
    REOPENED = "reopened"
    SYSTEM = "system"


class AutomationTrigger(StrEnum):
    TICKET_CREATED = "ticket_created"
    UNACKNOWLEDGED = "unacknowledged"
    CRITICAL_UNRESOLVED = "critical_unresolved"
    REPEATED_REOPEN = "repeated_reopen"


class SLAType(StrEnum):
    RESPONSE = "response"
    RESOLUTION = "resolution"


class EscalationTarget(StrEnum):
    ENGINEER = "engineer"
    TEAM_LEAD = "team_lead"
    MANAGER = "manager"
