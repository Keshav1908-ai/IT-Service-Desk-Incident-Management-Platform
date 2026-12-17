"""Idempotent reference data: roles, permissions, calendars, SLA policies, rules and categories."""
from datetime import date

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.permissions import DEFAULT_ROLE_PERMISSIONS, PERMISSION_DESCRIPTIONS, ROLE_DESCRIPTIONS
from app.models import (
    AutomationRule,
    BusinessCalendar,
    BusinessHoliday,
    Category,
    Department,
    EscalationRule,
    Permission,
    Role,
    RolePermission,
    SLAPolicy,
    Subcategory,
)

DEPARTMENTS = ["Finance", "Human Resources", "Sales", "Marketing", "Engineering", "Operations", "Legal", "Customer Success"]

CATEGORIES = [
    ("Hardware Issues", "Laptops, desktops, printers and peripherals", "monitor", "#64748b",
     ["Laptop", "Desktop", "Printer", "Peripherals", "Mobile Device"]),
    ("Software Issues", "Installation, licensing and application crashes", "app-window", "#6366f1",
     ["Installation", "Licensing", "Crash", "Update"]),
    ("Network Connectivity", "Wi-Fi, VPN, LAN and DNS problems", "wifi", "#0ea5e9", ["Wi-Fi", "VPN", "LAN", "DNS"]),
    ("Account and Access Issues", "Passwords, MFA and permissions", "key-round", "#f59e0b",
     ["Password Reset", "MFA", "Permissions", "New Account"]),
    ("Email and Communication", "Mail, chat and calendar services", "mail", "#14b8a6",
     ["Outlook", "Teams", "Shared Mailbox", "Calendar"]),
    ("Security Incidents", "Phishing, malware and suspicious activity", "shield-alert", "#ef4444",
     ["Phishing", "Malware", "Data Leak", "Suspicious Login"]),
    ("Infrastructure Issues", "Servers, storage, backup and virtualization", "server", "#8b5cf6",
     ["Server", "Storage", "Backup", "Virtualization"]),
    ("Database Issues", "Performance, connectivity and replication", "database", "#ec4899",
     ["Performance", "Connectivity", "Replication", "Backup / Restore"]),
    ("Application Errors", "Line-of-business application faults", "bug", "#f97316",
     ["ERP", "CRM", "HR Portal", "Internal Tools"]),
    ("Other", "Anything that does not fit another category", "circle-help", "#94a3b8", ["General Inquiry"]),
]


def seed_reference_data(db: Session) -> None:
    # Roles & permissions
    perms = {p.name: p for p in db.scalars(select(Permission))}
    for name, desc in PERMISSION_DESCRIPTIONS.items():
        if name not in perms:
            perms[name] = Permission(name=name, description=desc)
            db.add(perms[name])
    db.flush()
    for role_name, perm_names in DEFAULT_ROLE_PERMISSIONS.items():
        role = db.scalar(select(Role).where(Role.name == role_name))
        if role is None:
            role = Role(name=role_name, description=ROLE_DESCRIPTIONS[role_name])
            db.add(role)
            db.flush()
        existing = set(db.scalars(select(RolePermission.permission_id).where(RolePermission.role_id == role.id)))
        for pn in perm_names:
            if perms[pn].id not in existing:
                db.add(RolePermission(role_id=role.id, permission_id=perms[pn].id))

    for d in DEPARTMENTS:
        if not db.scalar(select(Department.id).where(Department.name == d)):
            db.add(Department(name=d, description=f"{d} department"))

    # Calendars & SLA policies
    business = db.scalar(select(BusinessCalendar).where(BusinessCalendar.name == "Standard Business Hours"))
    if business is None:
        business = BusinessCalendar(name="Standard Business Hours", timezone="UTC",
                                    configuration={"mode": "business", "work_days": [0, 1, 2, 3, 4], "start": "09:00", "end": "18:00"})
        db.add(business)
        db.flush()
        for day, desc in [(date(2026, 12, 25), "Christmas Day"), (date(2027, 1, 1), "New Year's Day"),
                          (date(2026, 11, 26), "Company Holiday"), (date(2027, 5, 31), "Memorial Day")]:
            db.add(BusinessHoliday(calendar_id=business.id, holiday_date=day, description=desc))
    always = db.scalar(select(BusinessCalendar).where(BusinessCalendar.name == "24x7 Critical Coverage"))
    if always is None:
        always = BusinessCalendar(name="24x7 Critical Coverage", timezone="UTC", configuration={"mode": "24x7"})
        db.add(always)
        db.flush()
    if not db.scalar(select(SLAPolicy.id)):
        for prio, name, resp, res, cal in [
            ("P1", "Critical — 24x7", 15, 240, always), ("P2", "High — Business hours", 30, 480, business),
            ("P3", "Medium — Business hours", 240, 1440, business), ("P4", "Low — Business hours", 480, 4320, business),
        ]:
            db.add(SLAPolicy(name=name, priority=prio, response_time_minutes=resp, resolution_time_minutes=res,
                             business_calendar_id=cal.id))

    if not db.scalar(select(EscalationRule.id)):
        db.add_all([
            EscalationRule(name="75% resolution SLA warning", sla_type="resolution", threshold_percentage=75,
                           target_role="engineer", mark_escalated=False),
            EscalationRule(name="90% — notify team lead", sla_type="resolution", threshold_percentage=90,
                           target_role="team_lead", mark_escalated=False),
            EscalationRule(name="Resolution SLA breached — escalate to manager", sla_type="resolution",
                           threshold_percentage=100, target_role="manager", mark_escalated=True),
            EscalationRule(name="First response SLA breached", sla_type="response", threshold_percentage=100,
                           target_role="team_lead", mark_escalated=False),
        ])
    if not db.scalar(select(AutomationRule.id)):
        db.add_all([
            AutomationRule(name="Auto-assign new tickets", trigger_type="ticket_created",
                           description="Route new tickets to the category's team and balance load across available engineers.",
                           conditions={"priorities": [], "category_ids": []}, actions={"auto_assign": True}),
            AutomationRule(name="Unacknowledged high-priority tickets", trigger_type="unacknowledged",
                           description="Alert the team lead when P1/P2 tickets are not acknowledged within 15 minutes.",
                           conditions={"minutes": 15, "priorities": ["P1", "P2"]}, actions={"notify": "team_lead", "escalate": False}),
            AutomationRule(name="Critical incident open > 2 hours", trigger_type="critical_unresolved",
                           description="Notify managers when a P1 incident remains unresolved for two hours.",
                           conditions={"hours": 2, "priorities": ["P1"]}, actions={"notify": "manager", "escalate": False}),
            AutomationRule(name="Repeatedly reopened tickets", trigger_type="repeated_reopen",
                           description="Escalate tickets that are reopened two or more times.",
                           conditions={"count": 2}, actions={"notify": "team_lead", "escalate": True}),
        ])

    for name, desc, icon, color, subs in CATEGORIES:
        cat = db.scalar(select(Category).where(Category.name == name))
        if cat is None:
            cat = Category(name=name, description=desc, icon=icon, color=color)
            cat.subcategories = [Subcategory(name=s) for s in subs]
            db.add(cat)
    db.commit()
