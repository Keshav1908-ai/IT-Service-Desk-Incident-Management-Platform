from app.core.security import create_access_token
from tests.conftest import PASSWORD, auth


def test_login_success_returns_token_and_cookie(client, users):
    r = client.post("/api/v1/auth/login", json={"email": "emp@test.example.com", "password": PASSWORD})
    assert r.status_code == 200
    body = r.json()
    assert body["access_token"] and body["user"]["role"]["name"] == "employee"
    assert "tickets.create" in body["user"]["permissions"]
    assert "relay_refresh" in r.cookies
    me = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {body['access_token']}"})
    assert me.status_code == 200 and me.json()["email"] == "emp@test.example.com"


def test_login_invalid_password(client, users):
    r = client.post("/api/v1/auth/login", json={"email": "emp@test.example.com", "password": "wrong-pass1"})
    assert r.status_code == 401
    assert r.json()["error"]["code"] == "invalid_credentials"


def test_login_unknown_user_same_error(client, users):
    r = client.post("/api/v1/auth/login", json={"email": "nobody@test.example.com", "password": "whatever1"})
    assert r.status_code == 401 and r.json()["error"]["code"] == "invalid_credentials"


def test_inactive_user_cannot_login(client, db, users):
    users["emp"].is_active = False
    db.commit()
    r = client.post("/api/v1/auth/login", json={"email": "emp@test.example.com", "password": PASSWORD})
    assert r.status_code == 401 and r.json()["error"]["code"] == "account_inactive"


def test_expired_token_rejected(client, users):
    token = create_access_token(users["emp"].id, "employee", expires_minutes=-1)
    r = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert r.status_code == 401 and r.json()["error"]["code"] == "token_expired"


def test_unauthenticated_and_tampered_tokens(client, users):
    assert client.get("/api/v1/tickets").status_code == 401
    r = client.get("/api/v1/tickets", headers={"Authorization": "Bearer not.a.jwt"})
    assert r.status_code == 401 and r.json()["error"]["code"] == "invalid_token"


def test_refresh_rotates_and_logout_revokes(client, users):
    r = client.post("/api/v1/auth/login", json={"email": "eng1@test.example.com", "password": PASSWORD})
    old_cookie = r.cookies["relay_refresh"]
    r2 = client.post("/api/v1/auth/refresh")
    assert r2.status_code == 200 and r2.json()["access_token"]
    # The rotated-out refresh token can no longer be used
    r3 = client.post("/api/v1/auth/refresh", json={"refresh_token": old_cookie})
    assert r3.status_code == 401
    client.post("/api/v1/auth/logout")
    client.cookies.clear()
    assert client.post("/api/v1/auth/refresh").status_code == 401


def test_login_rate_limited(client, users):
    codes = [client.post("/api/v1/auth/login", json={"email": "emp@test.example.com", "password": "bad-pass-1"}).status_code
             for _ in range(12)]
    assert 429 in codes


def test_change_password(client, users):
    h = auth(users["emp"])
    r = client.post("/api/v1/auth/change-password", json={"current_password": "wrong1234", "new_password": "NewPass123"}, headers=h)
    assert r.status_code == 422
    r = client.post("/api/v1/auth/change-password", json={"current_password": PASSWORD, "new_password": "NewPass123"}, headers=h)
    assert r.status_code == 200
    ok = client.post("/api/v1/auth/login", json={"email": "emp@test.example.com", "password": "NewPass123"})
    assert ok.status_code == 200


def test_audit_never_contains_passwords(client, db, users):
    from sqlalchemy import select

    from app.models import AuditLog
    client.post("/api/v1/auth/login", json={"email": "emp@test.example.com", "password": PASSWORD})
    client.post("/api/v1/auth/login", json={"email": "emp@test.example.com", "password": "Secret999x"})
    dump = " ".join(str((a.old_value, a.new_value, a.meta)) for a in db.scalars(select(AuditLog)))
    assert PASSWORD not in dump and "Secret999x" not in dump
