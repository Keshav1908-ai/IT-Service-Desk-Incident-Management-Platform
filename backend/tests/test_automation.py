from datetime import timedelta

from sqlalchemy import select

from app.database.types import frozen_time
from app.models import AutomationRule, EscalationEvent, Notification, RecurringIncident, Ticket
from app.schemas.ticket import TicketCreate
from app.services import escalation_service, ticket_service
from tests.conftest import auth, category_id, create_ticket, utc


def _enable_auto_assign(db, active=True):
    rule = db.scalar(select(AutomationRule).where(AutomationRule.trigger_type == "ticket_created"))
    rule.is_active = active
    db.commit()


def test_auto_assignment_prefers_skilled_then_least_loaded(client, db, users):
    _enable_auto_assign(db)
    t = create_ticket(client, db, users["emp"])  # Hardware -> Service Desk; eng2 has the skill
    assert t["assigned_engineer"]["id"] == users["eng2"].id and t["status"] == "assigned"
    # Software issue: no skill match -> least loaded engineer in Service Desk (eng1)
    t2 = create_ticket(client, db, users["emp"], category_id=category_id(db, "Software Issues"))
    assert t2["assigned_engineer"]["id"] == users["eng1"].id


def test_auto_assignment_skips_unavailable_and_inactive(client, db, users):
    _enable_auto_assign(db)
    users["eng2"].is_available = False
    users["eng1"].is_active = False
    db.commit()
    t = create_ticket(client, db, users["emp"])
    assert t["assigned_engineer"] is None and t["assigned_team"]["name"] == "Service Desk"
    note = db.scalar(select(Notification).where(Notification.related_ticket_id == t["id"],
                                                Notification.user_id == users["manager"].id))
    assert note is not None and "Unassigned" in note.title


def test_auto_assignment_disabled_leaves_queue(client, db, users):
    _enable_auto_assign(db, False)
    t = create_ticket(client, db, users["emp"])
    assert t["assigned_engineer"] is None and t["status"] == "open"


def test_sla_breach_escalates_once(db, users):
    _enable_auto_assign(db, False)
    start = utc(2026, 12, 14, 9, 0)
    with frozen_time(start):
        t = ticket_service.create_ticket(db, users["emp"], TicketCreate(
            title="Core switch down", description="Entire floor offline after power blip",
            category_id=category_id(db), impact="high", urgency="high"), run_automation=False)
    assert t.priority == "P1"  # 4h on 24x7 calendar
    escalation_service.run_all(db, start + timedelta(hours=3, minutes=10))  # ~79% -> warning
    kinds = [e.kind for e in db.scalars(select(EscalationEvent).where(EscalationEvent.ticket_id == t.id))]
    assert "warning" in kinds and "escalation" not in kinds
    escalation_service.run_all(db, start + timedelta(hours=5))  # breached -> escalation
    escalation_service.run_all(db, start + timedelta(hours=6))  # must not fire twice
    db.refresh(t)
    events = db.scalars(select(EscalationEvent).where(EscalationEvent.ticket_id == t.id)).all()
    breach_events = [e for e in events if e.reason.startswith("Resolution SLA breached")]
    assert len(breach_events) == 1
    assert t.status == "escalated" and t.escalation_level == 1
    managers_notified = db.scalar(select(Notification).where(Notification.user_id == users["manager"].id,
                                                             Notification.notification_type == "sla_breach"))
    assert managers_notified is not None


def test_unacknowledged_rule_notifies_team_lead(db, users):
    _enable_auto_assign(db, False)
    start = utc(2026, 12, 14, 9, 0)
    with frozen_time(start):
        t = ticket_service.create_ticket(db, users["emp"], TicketCreate(
            title="Payroll system unreachable", description="Payroll portal times out for everyone",
            category_id=category_id(db), impact="high", urgency="medium"), run_automation=False)
    escalation_service.run_all(db, start + timedelta(minutes=20))
    ev = db.scalar(select(EscalationEvent).where(EscalationEvent.ticket_id == t.id, EscalationEvent.rule_key.like("auto:%")))
    assert ev is not None and "acknowledged" in ev.reason


def test_manual_escalation_preserves_assignment(client, db, users):
    t = create_ticket(client, db, users["emp"])
    client.post(f"/api/v1/tickets/{t['id']}/assign", json={"engineer_id": users["eng1"].id}, headers=auth(users["manager"]))
    r = client.post(f"/api/v1/tickets/{t['id']}/escalate", json={"reason": "Needs vendor involvement"}, headers=auth(users["eng1"]))
    assert r.status_code == 200
    data = r.json()
    assert data["status"] == "escalated" and data["escalation_level"] == 1
    assert data["assigned_engineer"]["id"] == users["eng1"].id
    history = client.get(f"/api/v1/tickets/{t['id']}/escalations", headers=auth(users["manager"])).json()
    assert history[0]["assignee_at_time"]["id"] == users["eng1"].id


def test_repeated_reopen_escalates(client, db, users):
    t = create_ticket(client, db, users["emp"])
    tid, eng, emp = t["id"], auth(users["eng1"]), auth(users["emp"])
    client.post(f"/api/v1/tickets/{tid}/assign", json={"engineer_id": users["eng1"].id}, headers=auth(users["manager"]))
    for _ in range(2):
        client.post(f"/api/v1/tickets/{tid}/status", json={"status": "in_progress"}, headers=eng)
        client.post(f"/api/v1/tickets/{tid}/resolve", json={"resolution_notes": "Applied the standard fix."}, headers=eng)
        client.post(f"/api/v1/tickets/{tid}/reopen", json={"reason": "Still broken"}, headers=emp)
    ticket = db.get(Ticket, tid)
    db.refresh(ticket)
    assert ticket.reopen_count == 2 and ticket.status == "escalated"


def test_recurring_incident_detection(client, db, users):
    _enable_auto_assign(db, False)
    for suffix in ["", " again", " for the whole team"]:
        create_ticket(client, db, users["emp"], title="VPN connection drops every few minutes" + suffix,
                      description="The VPN connection drops every few minutes from home.",
                      category_id=category_id(db, "Network Connectivity"), affected_service="GlobalProtect VPN")
    create_ticket(client, db, users["emp"], title="Printer out of toner", category_id=category_id(db, "Network Connectivity"))
    clusters = db.scalars(select(RecurringIncident)).all()
    assert len(clusters) == 1 and clusters[0].occurrence_count == 3
    listed = client.get("/api/v1/tickets?recurring=true", headers=auth(users["manager"])).json()
    assert listed["total"] == 3 and listed["items"][0]["recurring"]["occurrence_count"] == 3
    api = client.get("/api/v1/recurring-incidents", headers=auth(users["manager"])).json()
    assert api[0]["affected_service"] == "GlobalProtect VPN"


def test_similarity_is_lexical():
    from app.services.recurring_incident_service import jaccard, tokens
    assert jaccard(tokens("Outlook not syncing emails"), tokens("Outlook not syncing new emails")) > 0.6
    assert jaccard(tokens("Outlook not syncing emails"), tokens("Printer jammed")) == 0


def test_dashboard_metrics_come_from_database(client, db, users):
    h = auth(users["admin"])
    empty = client.get("/api/v1/dashboard/admin", headers=h).json()
    assert empty["totals"]["all_time"] == 0
    create_ticket(client, db, users["emp"], impact="high", urgency="high")
    data = client.get("/api/v1/dashboard/admin", headers=h).json()
    assert data["totals"]["all_time"] == 1 and data["totals"]["critical"] == 1
    assert data["kpis"]["current"]["created"] == 1
    assert sum(p["value"] for p in data["by_priority"]) == 1


def test_csv_export(client, db, users):
    create_ticket(client, db, users["emp"], title="=HYPERLINK(\"http://x\") laptop broken")
    r = client.get("/api/v1/reports/export?report=incidents&range=7d", headers=auth(users["manager"]))
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/csv")
    text = r.content.decode("utf-8-sig")
    assert text.splitlines()[0].startswith("ticket_number,title")
    assert "'=HYPERLINK" in text  # formula injection neutralised
