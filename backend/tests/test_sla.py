from datetime import date, time, timedelta
from zoneinfo import ZoneInfo

import pytest

from app.database.types import frozen_time
from app.models import Ticket
from app.services import sla_service
from app.services.sla_service import CalendarSpec, add_business_seconds, business_seconds_between
from tests.conftest import auth, create_ticket, utc

BUSINESS = CalendarSpec(tz=ZoneInfo("UTC"), mode="business", work_days=frozenset({0, 1, 2, 3, 4}),
                        start=time(9), end=time(18), holidays=frozenset({date(2026, 12, 25)}))
ALWAYS = CalendarSpec(mode="24x7")
H = 3600


def test_24x7_is_plain_arithmetic():
    assert add_business_seconds(utc(2026, 12, 19, 23, 0), 4 * H, ALWAYS) == utc(2026, 12, 20, 3, 0)


def test_within_same_business_day():
    assert add_business_seconds(utc(2026, 12, 14, 10, 0), 4 * H, BUSINESS) == utc(2026, 12, 14, 14, 0)


def test_rolls_over_to_next_business_day():
    # Monday 16:00 + 4h -> 2h Monday, 2h Tuesday -> Tue 11:00
    assert add_business_seconds(utc(2026, 12, 14, 16, 0), 4 * H, BUSINESS) == utc(2026, 12, 15, 11, 0)


def test_skips_weekend():
    # Friday 17:00 + 2h -> 1h Friday, 1h Monday -> Mon 10:00
    assert add_business_seconds(utc(2026, 12, 18, 17, 0), 2 * H, BUSINESS) == utc(2026, 12, 21, 10, 0)


def test_skips_holiday():
    # Thu 24 Dec 17:00 + 2h -> 1h Thu, Fri 25th is a holiday, weekend -> Mon 28 10:00
    assert add_business_seconds(utc(2026, 12, 24, 17, 0), 2 * H, BUSINESS) == utc(2026, 12, 28, 10, 0)


def test_created_outside_hours_starts_next_morning():
    assert add_business_seconds(utc(2026, 12, 19, 22, 0), 1 * H, BUSINESS) == utc(2026, 12, 21, 10, 0)


def test_business_seconds_between_excludes_nights_and_weekends():
    assert business_seconds_between(utc(2026, 12, 18, 17, 0), utc(2026, 12, 21, 10, 0), BUSINESS) == 2 * H
    assert business_seconds_between(utc(2026, 12, 21, 10, 0), utc(2026, 12, 18, 17, 0), BUSINESS) == 0


def test_timezone_aware_calendar():
    cal = CalendarSpec(tz=ZoneInfo("Asia/Kolkata"), mode="business", work_days=frozenset({0, 1, 2, 3, 4}),
                       start=time(9), end=time(18))
    # 03:30 UTC = 09:00 IST Monday -> +1h = 04:30 UTC
    assert add_business_seconds(utc(2026, 12, 14, 3, 30), H, cal) == utc(2026, 12, 14, 4, 30)


def test_ticket_deadlines_use_policy_calendar(client, db, users):
    # P3 (medium/medium) -> 4h response / 24h resolution on business calendar
    with frozen_time(utc(2026, 12, 14, 9, 0)):  # Monday 09:00
        t = create_ticket(client, db, users["emp"])
    assert t["priority"] == "P3"
    assert t["response_deadline"].startswith("2026-12-14T13:00")
    # 24 business hours = 2 days 6h (9h days) -> Wed 15:00
    assert t["resolution_deadline"].startswith("2026-12-16T15:00")
    with frozen_time(utc(2026, 12, 14, 9, 0)):
        p1 = create_ticket(client, db, users["emp"], impact="high", urgency="high")
    assert p1["priority"] == "P1" and p1["resolution_deadline"].startswith("2026-12-14T13:00")  # 24x7


@pytest.mark.parametrize("hours,expected", [(1, "on_track"), (5.9, "on_track"), (6.5, "approaching"),
                                            (7.5, "at_risk"), (9.5, "breached")])
def test_sla_status_thresholds(db, users, hours, expected):
    # P2 policy = 8 business hours. 75% = 6h, 90% = 7.2h
    from app.schemas.ticket import TicketCreate
    from app.services import ticket_service

    start = utc(2026, 12, 14, 9, 0)
    with frozen_time(start):
        t = ticket_service.create_ticket(db, users["emp"], TicketCreate(
            title="Payroll export failing", description="Export to bank fails with timeout error",
            category_id=1, impact="high", urgency="medium"), run_automation=False)
    assert t.priority == "P2"
    info = sla_service.evaluate(t, start + timedelta(hours=hours), sla_service.SLAContext(db))
    assert info["status"] == expected


def test_pause_and_resume_extends_deadline(client, db, users):
    start = utc(2026, 12, 14, 9, 0)
    with frozen_time(start):
        t = create_ticket(client, db, users["emp"])
        client.post(f"/api/v1/tickets/{t['id']}/assign", json={"engineer_id": users["eng1"].id}, headers=auth(users["manager"]))
    original = db.get(Ticket, t["id"]).resolution_deadline
    with frozen_time(start + timedelta(hours=1)):
        r = client.post(f"/api/v1/tickets/{t['id']}/status", json={"status": "pending_requester", "reason": "Need logs"},
                        headers=auth(users["eng1"]))
        assert r.status_code == 200 and r.json()["sla"]["status"] == "paused"
    with frozen_time(start + timedelta(hours=3)):
        r = client.post(f"/api/v1/tickets/{t['id']}/status", json={"status": "in_progress"}, headers=auth(users["eng1"]))
        assert r.status_code == 200
    db.expire_all()
    ticket = db.get(Ticket, t["id"])
    assert ticket.sla_paused_seconds == 2 * H
    assert ticket.resolution_deadline == add_business_seconds(original, 2 * H, BUSINESS)


def test_resolved_ticket_completed_within_sla(client, db, users):
    start = utc(2026, 12, 14, 9, 0)
    with frozen_time(start):
        t = create_ticket(client, db, users["emp"])
        client.post(f"/api/v1/tickets/{t['id']}/assign", json={"engineer_id": users["eng1"].id}, headers=auth(users["manager"]))
    with frozen_time(start + timedelta(hours=2)):
        r = client.post(f"/api/v1/tickets/{t['id']}/resolve", json={"resolution_notes": "Replaced the faulty RAM module."},
                        headers=auth(users["eng1"]))
    assert r.json()["sla"]["status"] == "met"
