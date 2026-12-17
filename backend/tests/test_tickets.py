import re

import pytest
from sqlalchemy import select

from app.models import AuditLog, Notification, TicketActivity
from app.services.priority_service import calculate_priority
from tests.conftest import auth, create_ticket


# ---------------------------------------------------------------------------- priority engine
@pytest.mark.parametrize("impact,urgency,expected", [
    ("high", "high", "P1"), ("high", "medium", "P2"), ("high", "low", "P3"),
    ("medium", "high", "P2"), ("medium", "medium", "P3"), ("medium", "low", "P4"),
    ("low", "high", "P3"), ("low", "medium", "P4"), ("low", "low", "P4"),
])
def test_priority_matrix(impact, urgency, expected):
    assert calculate_priority(impact, urgency).value == expected


def test_priority_override_authorization_and_audit(client, db, users):
    t = create_ticket(client, db, users["emp"])
    body = {"priority": "P1", "reason": "CEO laptop before board meeting"}
    assert client.post(f"/api/v1/tickets/{t['id']}/priority", json=body, headers=auth(users["emp"])).status_code == 403
    # Engineer not assigned to the ticket cannot override
    assert client.post(f"/api/v1/tickets/{t['id']}/priority", json=body, headers=auth(users["eng1"])).status_code == 403
    # Reason is mandatory
    r = client.post(f"/api/v1/tickets/{t['id']}/priority", json={"priority": "P1"}, headers=auth(users["manager"]))
    assert r.status_code == 422
    r = client.post(f"/api/v1/tickets/{t['id']}/priority", json=body, headers=auth(users["manager"]))
    assert r.status_code == 200
    data = r.json()
    assert data["priority"] == "P1" and data["calculated_priority"] == "P3" and data["priority_overridden"]
    log = db.scalar(select(AuditLog).where(AuditLog.action == "ticket.priority_changed"))
    assert log.user_id == users["manager"].id and log.meta["reason"] == body["reason"]


# ---------------------------------------------------------------------------- creation
def _no_auto_assign(db):
    from app.models import AutomationRule
    for rule in db.scalars(select(AutomationRule).where(AutomationRule.trigger_type == "ticket_created")):
        rule.is_active = False
    db.commit()


def test_ticket_creation(client, db, users):
    _no_auto_assign(db)
    t = create_ticket(client, db, users["emp"], impact="high", urgency="medium", affected_service="VPN")
    assert re.fullmatch(r"INC-\d{4}-\d{4}", t["ticket_number"])
    assert t["status"] == "open" and t["priority"] == "P2"
    assert t["response_deadline"] and t["resolution_deadline"] and t["sla"]["policy_name"]
    assert t["requester"]["id"] == users["emp"].id
    assert db.scalar(select(TicketActivity).where(TicketActivity.ticket_id == t["id"], TicketActivity.action == "created"))
    # requester confirmation + team lead notified
    recipients = set(db.scalars(select(Notification.user_id).where(Notification.related_ticket_id == t["id"])))
    assert {users["emp"].id, users["manager"].id} <= recipients
    t2 = create_ticket(client, db, users["emp"])
    assert int(t2["ticket_number"][-4:]) == int(t["ticket_number"][-4:]) + 1


def test_ticket_creation_validation(client, db, users):
    r = client.post("/api/v1/tickets", json={"title": "x", "description": "short", "category_id": 1,
                                             "impact": "huge", "urgency": "low"}, headers=auth(users["emp"]))
    assert r.status_code == 422
    fields = {d["field"] for d in r.json()["error"]["details"]}
    assert {"title", "description", "impact"} <= fields


# ---------------------------------------------------------------------------- lifecycle
def test_full_lifecycle(client, db, users):
    t = create_ticket(client, db, users["emp"])
    tid, eng, mgr, emp = t["id"], auth(users["eng1"]), auth(users["manager"]), auth(users["emp"])

    r = client.post(f"/api/v1/tickets/{tid}/assign", json={"engineer_id": users["eng1"].id}, headers=mgr)
    assert r.status_code == 200 and r.json()["status"] == "assigned"
    assert r.json()["assigned_engineer"]["id"] == users["eng1"].id

    r = client.post(f"/api/v1/tickets/{tid}/acknowledge", headers=eng)
    assert r.status_code == 200 and r.json()["first_response_at"]

    r = client.post(f"/api/v1/tickets/{tid}/status", json={"status": "in_progress"}, headers=eng)
    assert r.json()["status"] == "in_progress"

    # Resolution requires notes
    assert client.post(f"/api/v1/tickets/{tid}/resolve", json={"resolution_notes": "ok"}, headers=eng).status_code == 422
    r = client.post(f"/api/v1/tickets/{tid}/resolve", json={"resolution_notes": "Reseated the memory module."}, headers=eng)
    assert r.json()["status"] == "resolved" and r.json()["resolved_at"]

    r = client.post(f"/api/v1/tickets/{tid}/reopen", json={"reason": "It broke again"}, headers=emp)
    assert r.status_code == 200 and r.json()["status"] == "reopened" and r.json()["reopen_count"] == 1
    assert r.json()["resolved_at"] is None and r.json()["sla_cycle"] == 2

    client.post(f"/api/v1/tickets/{tid}/status", json={"status": "in_progress"}, headers=eng)
    client.post(f"/api/v1/tickets/{tid}/resolve", json={"resolution_notes": "Replaced the memory module."}, headers=eng)
    r = client.post(f"/api/v1/tickets/{tid}/close", headers=emp)
    assert r.json()["status"] == "closed" and r.json()["closed_at"]
    r = client.post(f"/api/v1/tickets/{tid}/rating", json={"rating": 5}, headers=emp)
    assert r.json()["satisfaction_rating"] == 5

    actions = [a["action"] for a in client.get(f"/api/v1/tickets/{tid}/activity", headers=mgr).json()]
    for expected in ("created", "assigned", "acknowledged", "status_changed", "resolved", "reopened", "closed", "rated"):
        assert expected in actions


def test_invalid_transitions_rejected(client, db, users):
    t = create_ticket(client, db, users["emp"])
    mgr = auth(users["manager"])
    r = client.post(f"/api/v1/tickets/{t['id']}/status", json={"status": "closed"}, headers=mgr)
    assert r.status_code in (403, 409)
    r = client.post(f"/api/v1/tickets/{t['id']}/reopen", json={"reason": "Not resolved yet"}, headers=mgr)
    assert r.status_code in (403, 409)
    r = client.post(f"/api/v1/tickets/{t['id']}/status", json={"status": "pending_requester"}, headers=mgr)
    assert r.status_code in (409, 422)  # needs a reason and a valid transition from 'open'


def test_lifecycle_transition_table():
    from app.services.lifecycle import can_transition
    assert can_transition("open", "assigned")
    assert can_transition("resolved", "closed")
    assert not can_transition("closed", "in_progress")
    assert not can_transition("open", "closed")
    assert not can_transition("resolved", "in_progress")


def test_pending_requires_reason(client, db, users):
    t = create_ticket(client, db, users["emp"])
    client.post(f"/api/v1/tickets/{t['id']}/assign", json={"engineer_id": users["eng1"].id}, headers=auth(users["manager"]))
    r = client.post(f"/api/v1/tickets/{t['id']}/status", json={"status": "pending_external"}, headers=auth(users["eng1"]))
    assert r.status_code == 422


def test_requester_reply_resumes_pending_ticket(client, db, users):
    t = create_ticket(client, db, users["emp"])
    client.post(f"/api/v1/tickets/{t['id']}/assign", json={"engineer_id": users["eng1"].id}, headers=auth(users["manager"]))
    client.post(f"/api/v1/tickets/{t['id']}/status", json={"status": "pending_requester", "reason": "Need a screenshot"},
                headers=auth(users["eng1"]))
    client.post(f"/api/v1/tickets/{t['id']}/comments", json={"content": "Screenshot attached"}, headers=auth(users["emp"]))
    assert client.get(f"/api/v1/tickets/{t['id']}", headers=auth(users["emp"])).json()["status"] == "in_progress"


def test_engineer_can_reject_assignment(client, db, users):
    t = create_ticket(client, db, users["emp"])
    client.post(f"/api/v1/tickets/{t['id']}/assign", json={"engineer_id": users["eng1"].id}, headers=auth(users["manager"]))
    r = client.post(f"/api/v1/tickets/{t['id']}/reject", json={"reason": "Outside my expertise"}, headers=auth(users["eng1"]))
    assert r.status_code == 200 and r.json()["status"] == "open" and r.json()["assigned_engineer"] is None


# ---------------------------------------------------------------------------- comments & access
def test_internal_notes_hidden_from_requester(client, db, users):
    t = create_ticket(client, db, users["emp"])
    mgr = auth(users["manager"])
    client.post(f"/api/v1/tickets/{t['id']}/comments", json={"content": "Public reply"}, headers=mgr)
    client.post(f"/api/v1/tickets/{t['id']}/comments", json={"content": "Secret internal note", "is_internal": True}, headers=mgr)
    staff_view = client.get(f"/api/v1/tickets/{t['id']}/comments", headers=mgr).json()
    requester_view = client.get(f"/api/v1/tickets/{t['id']}/comments", headers=auth(users["emp"])).json()
    assert len(staff_view) == 2 and len(requester_view) == 1
    assert all(not c["is_internal"] for c in requester_view)
    activity = client.get(f"/api/v1/tickets/{t['id']}/activity", headers=auth(users["emp"])).json()
    assert all(a["action"] != "internal_note" for a in activity)
    # Requesters cannot write internal notes
    r = client.post(f"/api/v1/tickets/{t['id']}/comments", json={"content": "x", "is_internal": True}, headers=auth(users["emp"]))
    assert r.status_code == 403


def test_sla_warnings_hidden_from_requester(client, db, users):
    from app.database.types import utcnow
    from app.models import Ticket
    from app.services import escalation_service

    t = create_ticket(client, db, users["emp"])
    ticket = db.get(Ticket, t["id"])
    escalation_service.escalate(db, ticket, "SLA 75% consumed", None, utcnow(), mark_escalated=False, kind="warning")
    db.commit()
    staff = client.get(f"/api/v1/tickets/{t['id']}/activity", headers=auth(users["manager"])).json()
    requester = client.get(f"/api/v1/tickets/{t['id']}/activity", headers=auth(users["emp"])).json()
    assert any(a["action"] == "sla_warning" for a in staff)
    assert all(a["action"] != "sla_warning" for a in requester)


def test_attachment_upload_rules(client, db, users):
    t = create_ticket(client, db, users["emp"])
    h = auth(users["emp"])
    ok = client.post(f"/api/v1/tickets/{t['id']}/attachments", files={"file": ("error.txt", b"stack trace", "text/plain")}, headers=h)
    assert ok.status_code == 201 and ok.json()["file_name"] == "error.txt"
    bad = client.post(f"/api/v1/tickets/{t['id']}/attachments", files={"file": ("evil.exe", b"MZ", "application/octet-stream")}, headers=h)
    assert bad.status_code == 422
    dl = client.get(f"/api/v1/attachments/{ok.json()['id']}/download", headers=h)
    assert dl.status_code == 200 and dl.content == b"stack trace"
    assert client.get(f"/api/v1/attachments/{ok.json()['id']}/download", headers=auth(users["emp2"])).status_code == 404


def test_ticket_visibility_scopes(client, db, users):
    mine = create_ticket(client, db, users["emp"])
    other_team = create_ticket(client, db, users["emp2"], category_id=db.scalar(
        select(__import__("app.models", fromlist=["Category"]).Category.id).where(
            __import__("app.models", fromlist=["Category"]).Category.name == "Database Issues")))
    # Employees see only their own tickets
    assert client.get(f"/api/v1/tickets/{other_team['id']}", headers=auth(users["emp"])).status_code == 404
    listed = client.get("/api/v1/tickets", headers=auth(users["emp"])).json()
    assert {t["id"] for t in listed["items"]} == {mine["id"]}
    # Engineers see their team's tickets but not other teams'
    assert client.get(f"/api/v1/tickets/{mine['id']}", headers=auth(users["eng1"])).status_code == 200
    assert client.get(f"/api/v1/tickets/{other_team['id']}", headers=auth(users["eng1"])).status_code == 404
    # Managers see everything
    assert client.get("/api/v1/tickets", headers=auth(users["manager"])).json()["total"] == 2


def test_list_filters_and_sorting(client, db, users):
    _no_auto_assign(db)
    create_ticket(client, db, users["emp"], title="Printer jammed on floor two", impact="low", urgency="low")
    create_ticket(client, db, users["emp"], title="Server room overheating", impact="high", urgency="high")
    h = auth(users["manager"])
    r = client.get("/api/v1/tickets?priority=P1", headers=h).json()
    assert r["total"] == 1 and r["items"][0]["priority"] == "P1"
    r = client.get("/api/v1/tickets?q=printer", headers=h).json()
    assert r["total"] == 1
    r = client.get("/api/v1/tickets?sort=resolution_deadline&page_size=1", headers=h).json()
    assert r["pages"] == 2 and r["items"][0]["priority"] == "P1"
    r = client.get("/api/v1/tickets?assignee=unassigned", headers=h).json()
    assert r["total"] == 2


def test_bulk_operations_require_permission(client, db, users):
    a = create_ticket(client, db, users["emp"])
    b = create_ticket(client, db, users["emp"])
    body = {"ticket_ids": [a["id"], b["id"]], "engineer_id": users["eng1"].id}
    assert client.post("/api/v1/tickets/bulk/assign", json=body, headers=auth(users["eng1"])).status_code == 403
    r = client.post("/api/v1/tickets/bulk/assign", json=body, headers=auth(users["manager"]))
    assert r.status_code == 200 and sorted(r.json()["updated"]) == sorted([a["id"], b["id"]])
    r = client.post("/api/v1/tickets/bulk/priority", json={"ticket_ids": [a["id"], 99999], "priority": "P2",
                                                           "reason": "Quarter-end impact"}, headers=auth(users["manager"]))
    assert r.json()["updated"] == [a["id"]] and r.json()["failed"][0]["id"] == 99999
