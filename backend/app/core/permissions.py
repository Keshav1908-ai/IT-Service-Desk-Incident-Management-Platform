"""Permission catalogue and default role -> permission mapping.

The mapping is seeded into the ``roles`` / ``permissions`` / ``role_permissions``
tables; authorization checks read the permissions from the database at request time.
"""
from app.core.enums import RoleName


class P:
    TICKETS_CREATE = "tickets.create"
    TICKETS_VIEW_ALL = "tickets.view_all"
    TICKETS_VIEW_TEAM = "tickets.view_team"
    TICKETS_EDIT = "tickets.edit"
    TICKETS_DELETE = "tickets.delete"
    TICKETS_ASSIGN = "tickets.assign"
    TICKETS_SELF_ASSIGN = "tickets.self_assign"
    TICKETS_WORK = "tickets.work"
    TICKETS_ESCALATE = "tickets.escalate"
    TICKETS_OVERRIDE_PRIORITY = "tickets.override_priority"
    TICKETS_BULK_UPDATE = "tickets.bulk_update"
    TICKETS_CLOSE = "tickets.close"
    COMMENTS_INTERNAL = "comments.internal"
    USERS_VIEW = "users.view"
    USERS_MANAGE = "users.manage"
    TEAMS_MANAGE = "teams.manage"
    CATEGORIES_MANAGE = "categories.manage"
    SLA_VIEW = "sla.view"
    SLA_MANAGE = "sla.manage"
    AUTOMATION_MANAGE = "automation.manage"
    AUDIT_VIEW = "audit.view"
    REPORTS_VIEW = "reports.view"
    WORKLOAD_VIEW = "workload.view"
    RECURRING_VIEW = "recurring.view"
    RECURRING_MANAGE = "recurring.manage"
    SETTINGS_MANAGE = "settings.manage"
    DASHBOARD_ADMIN = "dashboard.admin"
    DASHBOARD_MANAGER = "dashboard.manager"
    DASHBOARD_ENGINEER = "dashboard.engineer"


PERMISSION_DESCRIPTIONS: dict[str, str] = {
    P.TICKETS_CREATE: "Create tickets and report incidents",
    P.TICKETS_VIEW_ALL: "View every ticket in the organisation",
    P.TICKETS_VIEW_TEAM: "View tickets assigned to own teams and the unassigned queue",
    P.TICKETS_EDIT: "Edit ticket details",
    P.TICKETS_DELETE: "Delete tickets",
    P.TICKETS_ASSIGN: "Assign and reassign tickets to any engineer",
    P.TICKETS_SELF_ASSIGN: "Pick up tickets from the team queue",
    P.TICKETS_WORK: "Acknowledge, investigate, pend and resolve tickets",
    P.TICKETS_ESCALATE: "Escalate tickets",
    P.TICKETS_OVERRIDE_PRIORITY: "Override the calculated ticket priority",
    P.TICKETS_BULK_UPDATE: "Bulk assign / bulk update ticket priority",
    P.TICKETS_CLOSE: "Close resolved tickets on behalf of requesters",
    P.COMMENTS_INTERNAL: "Read and write internal notes",
    P.USERS_VIEW: "View the user directory",
    P.USERS_MANAGE: "Create, edit and deactivate users",
    P.TEAMS_MANAGE: "Manage support teams and membership",
    P.CATEGORIES_MANAGE: "Manage ticket categories",
    P.SLA_VIEW: "View SLA monitoring",
    P.SLA_MANAGE: "Manage SLA policies, calendars and escalation thresholds",
    P.AUTOMATION_MANAGE: "Manage automation rules",
    P.AUDIT_VIEW: "View the audit log",
    P.REPORTS_VIEW: "View reports, analytics and exports",
    P.WORKLOAD_VIEW: "View engineer workload",
    P.RECURRING_VIEW: "View recurring incidents",
    P.RECURRING_MANAGE: "Manage recurring incident investigations",
    P.SETTINGS_MANAGE: "Manage system settings",
    P.DASHBOARD_ADMIN: "Access the administrator dashboard",
    P.DASHBOARD_MANAGER: "Access the manager dashboard",
    P.DASHBOARD_ENGINEER: "Access the engineer dashboard",
}

ALL_PERMISSIONS = list(PERMISSION_DESCRIPTIONS.keys())

_ENGINEER = [
    P.TICKETS_CREATE, P.TICKETS_VIEW_TEAM, P.TICKETS_SELF_ASSIGN, P.TICKETS_WORK,
    P.TICKETS_ESCALATE, P.TICKETS_OVERRIDE_PRIORITY, P.COMMENTS_INTERNAL, P.DASHBOARD_ENGINEER,
]
_MANAGER = [
    P.TICKETS_CREATE, P.TICKETS_VIEW_ALL, P.TICKETS_VIEW_TEAM, P.TICKETS_EDIT, P.TICKETS_ASSIGN,
    P.TICKETS_SELF_ASSIGN, P.TICKETS_WORK, P.TICKETS_ESCALATE, P.TICKETS_OVERRIDE_PRIORITY,
    P.TICKETS_BULK_UPDATE, P.TICKETS_CLOSE, P.COMMENTS_INTERNAL, P.USERS_VIEW, P.TEAMS_MANAGE,
    P.SLA_VIEW, P.REPORTS_VIEW, P.WORKLOAD_VIEW, P.RECURRING_VIEW, P.RECURRING_MANAGE,
    P.DASHBOARD_MANAGER,
]

DEFAULT_ROLE_PERMISSIONS: dict[str, list[str]] = {
    RoleName.ADMIN.value: ALL_PERMISSIONS,
    RoleName.MANAGER.value: _MANAGER,
    RoleName.ENGINEER.value: _ENGINEER,
    RoleName.EMPLOYEE.value: [P.TICKETS_CREATE],
}

ROLE_DESCRIPTIONS = {
    RoleName.ADMIN.value: "Full system administration",
    RoleName.MANAGER.value: "IT manager / team lead",
    RoleName.ENGINEER.value: "Support engineer",
    RoleName.EMPLOYEE.value: "Employee / requester",
}
