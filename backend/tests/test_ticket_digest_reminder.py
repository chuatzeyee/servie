from datetime import datetime
from zoneinfo import ZoneInfo

import pytest
from sqlalchemy import select

from app.automations import digest_reminder
from app.models import Notification, NotificationKind, Role, UserStatus
from tests.conftest import make_user
from tests.ticket_fixtures import _make_xlsx, upload

pytestmark = pytest.mark.usefixtures("_plus_eight_from_april")  # its dates and hours are written for them
LOCAL = ZoneInfo("Asia/Manila")
# Week 40 of 2026 starts Monday 28 Sep; last complete week is Week 39 (21–27 Sep).
MONDAY_0030 = datetime(2026, 9, 28, 0, 30, tzinfo=LOCAL)  # still Sunday in UTC
READY = "Week 39 ticket digest is ready to review and send"
MISSING = "Week 39 digest: last week's exports aren't uploaded yet"


def _incident(number: str, opened: str) -> list[str]:
    return [number, opened, "Ann", "HR", "IT Systems", "", "", "Printer jammed", "Closed",
            "IT", ""]


def _digests(db) -> list[Notification]:
    return list(db.scalars(
        select(Notification).where(Notification.kind == NotificationKind.ticket_digest)
    ))


def test_digest_reminder_once_per_week_for_managers_only(db_session):
    admin = make_user(db_session, "head@example.com", role=Role.admin)
    manager = make_user(db_session, "mgr@example.com", role=Role.manager)
    make_user(db_session, "eng@example.com", role=Role.engineer)
    make_user(db_session, "old@example.com", role=Role.manager, status=UserStatus.disabled)

    assert digest_reminder(db_session, MONDAY_0030) == 2
    db_session.commit()
    assert sorted(n.user_id for n in _digests(db_session)) == sorted([admin.id, manager.id])

    # later the same local week (Monday morning, then Sunday night): nothing new
    assert digest_reminder(db_session, datetime(2026, 9, 28, 10, 0, tzinfo=LOCAL)) == 0
    assert digest_reminder(db_session, datetime(2026, 10, 4, 23, 59, tzinfo=LOCAL)) == 0
    # the next ISO week starts at Monday 00:00 local
    assert digest_reminder(db_session, datetime(2026, 10, 5, 0, 0, tzinfo=LOCAL)) == 2
    db_session.commit()
    assert len(_digests(db_session)) == 4


def test_digest_reminder_text_when_last_week_missing(client, db_session, engineer_headers):
    make_user(db_session, "mgr@example.com", role=Role.manager)
    # incidents end Friday 25 Sep: Week 39 is not fully uploaded
    upload(client, engineer_headers, "inc.xlsx",
           _make_xlsx([_incident("INC1", "25/09/2026 09:00:00")]))
    assert digest_reminder(db_session, MONDAY_0030) == 1
    db_session.commit()
    assert [n.text for n in _digests(db_session)] == [MISSING]


def test_digest_reminder_text_when_last_week_covered(client, db_session, engineer_headers):
    make_user(db_session, "mgr@example.com", role=Role.manager)
    upload(client, engineer_headers, "inc.xlsx",
           _make_xlsx([_incident("INC1", "27/09/2026 22:00:00")]))
    assert digest_reminder(db_session, MONDAY_0030) == 1
    db_session.commit()
    assert [n.text for n in _digests(db_session)] == [READY]


def test_sweep_reports_digest_notified(client, manager_headers):
    first = client.post("/api/notifications/sweep", headers=manager_headers).json()["data"]
    assert first["digest_notified"] == 1
    again = client.post("/api/notifications/sweep", headers=manager_headers).json()["data"]
    assert again["digest_notified"] == 0
    items = client.get("/api/notifications", headers=manager_headers).json()["data"]["items"]
    assert [n["kind"] for n in items] == ["ticket_digest"]
