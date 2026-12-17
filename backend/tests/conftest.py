import os

os.environ.update({
    "DATABASE_URL": "sqlite://",
    "SCHEDULER_ENABLED": "false",
    "BCRYPT_ROUNDS": "4",
    "LOG_LEVEL": "WARNING",
    "LOG_JSON": "false",
    "SECRET_KEY": "test-secret-key-for-pytest-only-0123456789",
})

import tempfile  # noqa: E402
from datetime import datetime, timezone  # noqa: E402

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import create_engine, event, select  # noqa: E402
from sqlalchemy.pool import StaticPool  # noqa: E402

import app.models  # noqa: E402,F401
from app.core.config import get_settings  # noqa: E402
from app.core.security import create_access_token, hash_password  # noqa: E402
from app.database import connection  # noqa: E402
from app.database.bootstrap import seed_reference_data  # noqa: E402
from app.models import Category, Department, EngineerSkill, Role, SupportTeam, TeamMember, User  # noqa: E402

test_engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)


@event.listens_for(test_engine, "connect")
def _fk_on(dbapi_conn, _):
    dbapi_conn.execute("PRAGMA foreign_keys=ON")


connection.engine = test_engine
connection.SessionLocal.configure(bind=test_engine)
get_settings().UPLOAD_DIR = tempfile.mkdtemp(prefix="itsm-test-uploads-")

PASSWORD = "Passw0rd!"


@pytest.fixture()
def db():
    connection.Base.metadata.drop_all(test_engine)
    connection.Base.metadata.create_all(test_engine)
    session = connection.SessionLocal()
    seed_reference_data(session)
    yield session
    session.close()


@pytest.fixture()
def users(db):
    roles = {r.name: r for r in db.scalars(select(Role))}
    dept = db.scalar(select(Department).where(Department.name == "Finance"))
    pw = hash_password(PASSWORD)
    spec = {
        "admin": "admin", "manager": "manager", "eng1": "engineer", "eng2": "engineer",
        "eng_other": "engineer", "emp": "employee", "emp2": "employee",
    }
    out = {}
    for key, role in spec.items():
        u = User(full_name=key.title(), email=f"{key}@test.example.com", password_hash=pw, role_id=roles[role].id,
                 department_id=dept.id)
        db.add(u)
        out[key] = u
    db.flush()
    desk = SupportTeam(name="Service Desk", team_lead_id=out["manager"].id)
    other = SupportTeam(name="Other Team", team_lead_id=out["manager"].id)
    db.add_all([desk, other])
    db.flush()
    db.add_all([TeamMember(team_id=desk.id, user_id=out["eng1"].id), TeamMember(team_id=desk.id, user_id=out["eng2"].id),
                TeamMember(team_id=other.id, user_id=out["eng_other"].id)])
    for c in db.scalars(select(Category)):
        c.default_team_id = other.id if c.name == "Database Issues" else desk.id
    hw = db.scalar(select(Category).where(Category.name == "Hardware Issues"))
    db.add(EngineerSkill(user_id=out["eng2"].id, category_id=hw.id))
    db.commit()
    out["_teams"] = {"desk": desk, "other": other}
    return out


@pytest.fixture()
def client(db):
    from app.api.deps import login_limiter
    from app.main import app as fastapi_app

    login_limiter.reset()
    with TestClient(fastapi_app) as c:
        yield c


def auth(user: User) -> dict:
    return {"Authorization": f"Bearer {create_access_token(user.id, user.role_name)}"}


def category_id(db, name: str = "Hardware Issues") -> int:
    return db.scalar(select(Category.id).where(Category.name == name))


def ticket_payload(db, **overrides) -> dict:
    data = {"title": "Laptop will not boot", "description": "The laptop shows a black screen after the logo.",
            "category_id": category_id(db), "impact": "medium", "urgency": "medium"}
    data.update(overrides)
    return data


def create_ticket(client, db, user, **overrides) -> dict:
    r = client.post("/api/v1/tickets", json=ticket_payload(db, **overrides), headers=auth(user))
    assert r.status_code == 201, r.text
    return r.json()


def utc(*args) -> datetime:
    return datetime(*args, tzinfo=timezone.utc)
