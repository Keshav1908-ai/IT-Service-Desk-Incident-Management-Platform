import pytest

from tests.conftest import auth

ENDPOINTS = [
    # (method, path, allowed roles)
    ("get", "/api/v1/users", {"admin", "manager"}),
    ("get", "/api/v1/audit-logs", {"admin"}),
    ("get", "/api/v1/reports/incidents", {"admin", "manager"}),
    ("get", "/api/v1/reports/export?report=sla", {"admin", "manager"}),
    ("get", "/api/v1/sla/overview", {"admin", "manager"}),
    ("get", "/api/v1/dashboard/admin", {"admin"}),
    ("get", "/api/v1/dashboard/manager", {"admin", "manager"}),
    ("get", "/api/v1/dashboard/engineer", {"admin", "eng1"}),
    ("get", "/api/v1/dashboard/requester", {"admin", "manager", "eng1", "emp"}),
    ("get", "/api/v1/automation/rules", {"admin"}),
    ("get", "/api/v1/settings", {"admin"}),
    ("get", "/api/v1/analytics/engineer-workload", {"admin", "manager"}),
    ("get", "/api/v1/recurring-incidents", {"admin", "manager"}),
]
ROLES = ["admin", "manager", "eng1", "emp"]


@pytest.mark.parametrize("method,path,allowed", ENDPOINTS)
def test_role_matrix(client, users, method, path, allowed):
    for role in ROLES:
        r = getattr(client, method)(path, headers=auth(users[role]))
        if role in allowed:
            assert r.status_code == 200, f"{role} should access {path}: {r.text}"
        else:
            assert r.status_code == 403, f"{role} must not access {path}"


def test_only_admin_manages_users(client, users):
    body = {"full_name": "New Person", "email": "new@test.example.com", "password": "Welcome123", "role": "employee"}
    assert client.post("/api/v1/users", json=body, headers=auth(users["manager"])).status_code == 403
    r = client.post("/api/v1/users", json=body, headers=auth(users["admin"]))
    assert r.status_code == 201 and r.json()["role"]["name"] == "employee"
    assert client.post("/api/v1/users", json=body, headers=auth(users["admin"])).status_code == 409
    weak = {**body, "email": "weak@test.example.com", "password": "short"}
    assert client.post("/api/v1/users", json=weak, headers=auth(users["admin"])).status_code == 422


def test_admin_cannot_deactivate_self_and_deactivation_blocks_login(client, users):
    assert client.delete(f"/api/v1/users/{users['admin'].id}", headers=auth(users["admin"])).status_code == 422
    r = client.delete(f"/api/v1/users/{users['emp'].id}", headers=auth(users["admin"]))
    assert r.status_code == 200 and r.json()["is_active"] is False
    assert client.get("/api/v1/auth/me", headers=auth(users["emp"])).status_code == 401


def test_sla_policy_management(client, users):
    policies = client.get("/api/v1/sla/policies", headers=auth(users["admin"])).json()
    p3 = next(p for p in policies if p["priority"] == "P3")
    body = {"resolution_time_minutes": 1200}
    assert client.put(f"/api/v1/sla/policies/{p3['id']}", json=body, headers=auth(users["manager"])).status_code == 403
    r = client.put(f"/api/v1/sla/policies/{p3['id']}", json=body, headers=auth(users["admin"]))
    assert r.status_code == 200 and r.json()["resolution_time_minutes"] == 1200


def test_settings_validation(client, users):
    h = auth(users["admin"])
    assert client.put("/api/v1/settings", json={"values": {"sla_approaching_pct": 95}}, headers=h).status_code == 422
    r = client.put("/api/v1/settings", json={"values": {"reopen_window_days": 7}}, headers=h)
    assert r.status_code == 200 and r.json()["values"]["reopen_window_days"] == 7


def test_audit_log_is_read_only(client, users):
    h = auth(users["admin"])
    assert client.delete("/api/v1/audit-logs/1", headers=h).status_code in (404, 405)
    assert client.put("/api/v1/audit-logs/1", json={}, headers=h).status_code in (404, 405)


def test_global_search_respects_permissions(client, db, users):
    from tests.conftest import create_ticket
    create_ticket(client, db, users["emp"], title="Unique zebra printer failure")
    emp = client.get("/api/v1/search?q=zebra", headers=auth(users["emp2"])).json()
    assert emp["tickets"] == [] and emp["users"] == []
    mgr = client.get("/api/v1/search?q=zebra", headers=auth(users["manager"])).json()
    assert len(mgr["tickets"]) == 1
