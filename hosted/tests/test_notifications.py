"""Notifications and the sweep, from rows written directly: the public tests of both make their tasks,
keys and tickets through endpoints that are ported by others."""

from __future__ import annotations

import re
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import pytest

from app.models import (
    AuditLog,
    KeyIssue,
    Notification,
    NotificationKind,
    Role,
    Task,
    TaskStatus,
    TicketBatch,
    TicketRow,
    UserStatus,
    WarehouseKey,
)
from tests.conftest import auth_headers, make_user

LIST, SWEEP = "/api/notifications", "/api/notifications/sweep"


@pytest.fixture()
def bo(client, db_session):
    return make_user(db_session, "bo@example.com", name="Bo Lim")


@pytest.fixture()
def bo_headers(client, bo):
    from tests.conftest import login

    return {"Authorization": f"Bearer {login(client, 'bo@example.com')}"}


def add(db, *rows):
    db.add_all(rows)
    db.commit()
    return rows[0]


def told(db, user_id: int) -> list[str]:
    db.expire_all()
    return [n.text for n in db.query(Notification).filter_by(user_id=user_id).order_by(Notification.id)]


def test_the_list_is_the_callers_newest_first_with_who_did_it(client, db_session, bo, bo_headers):
    ann = make_user(db_session, "ann@example.com", role=Role.manager, name="Ann Tan")
    at = datetime(2026, 12, 1, 9, 30, 0, 123400, tzinfo=timezone.utc)
    add(db_session,
        Notification(user_id=bo.id, kind=NotificationKind.comment, text="older", actor_id=ann.id, created_at=at),
        Notification(user_id=bo.id, kind=NotificationKind.mention, text="newer", created_at=at + timedelta(seconds=1), read_at=at.replace(microsecond=0)),
        Notification(user_id=ann.id, kind=NotificationKind.mention, text="not his"))
    data = client.get(LIST, headers=bo_headers).json()["data"]
    assert ([n["text"] for n in data["items"]], data["unread"]) == (["newer", "older"], 1)
    newer, older = data["items"]
    assert (older["created_at"], older["read_at"]) == ("2026-12-01T09:30:00.123400+00:00", None)
    assert (newer["read_at"], newer["actor"]) == ("2026-12-01T09:30:00+00:00", None)
    assert older["actor"] == {
        "id": ann.id, "email": "ann@example.com", "full_name": "Ann Tan", "role": "manager", "title": "", "status": "active",
        "job_title_id": None, "job_title": None, "profile_id": None, "positions": [], "access": None, "has_overrides": False,
    }
    unread = client.get(LIST, params={"unread_only": "true"}, headers=bo_headers).json()["data"]
    assert [n["text"] for n in unread["items"]] == ["older"]


def test_fifty_are_listed_and_all_are_counted(client, db_session, bo, bo_headers):
    add(db_session, *(Notification(user_id=bo.id, kind=NotificationKind.comment, text=str(n)) for n in range(60)))
    data = client.get(LIST, headers=bo_headers).json()["data"]
    assert (len(data["items"]), data["unread"]) == (50, 60)


def test_reading_one_and_all_and_nobody_elses(client, db_session, bo, bo_headers):
    other = auth_headers(client, db_session, "eng@example.com")
    first = add(db_session, *(Notification(user_id=bo.id, kind=NotificationKind.comment, text=str(n)) for n in range(3)))
    unread = lambda: client.get(LIST, headers=bo_headers).json()["data"]["unread"]  # noqa: E731
    assert client.post(f"{LIST}/{first.id}/read", headers=other).json() == {"success": True, "data": None, "error": None}
    assert client.post(f"{LIST}/99999999999/read", headers=bo_headers).status_code == 200
    assert unread() == 3
    client.post(f"{LIST}/{first.id}/read", headers=bo_headers)
    assert unread() == 2
    client.post(f"{LIST}/read-all", headers=bo_headers)
    assert unread() == 0


def test_only_those_who_manage_tasks_may_sweep(client, engineer_headers):
    assert client.post(SWEEP, headers=engineer_headers).status_code == 403


def test_a_task_blocked_for_a_week_is_raised_once_and_told_once_a_day(client, db_session, bo, admin_headers, freeze):
    old = datetime.now(timezone.utc) - timedelta(days=8)
    stale = add(db_session, Task(title="Stuck", owner_id=bo.id, status=TaskStatus.blocked, updated_at=old))
    fresh = add(db_session, Task(title="Just stuck", owner_id=bo.id, status=TaskStatus.blocked, updated_at=old))
    add(db_session, AuditLog(action="task_status", entity_type="task", entity_id=fresh.id, detail='{"status": "blocked"}'))
    result = client.post(SWEEP, headers=admin_headers).json()["data"]
    assert (result["stale_blocked_flagged"], result["notifications_sent"]) == (1, 1)
    assert told(db_session, bo.id) == ["Blocked for over a week: Stuck"]
    assert (db_session.get(Task, stale.id).raise_at_huddle, db_session.get(Task, fresh.id).raise_at_huddle) == (True, False)
    assert db_session.query(AuditLog).filter_by(action="auto_flag_stale_blocked", entity_id=stale.id).one().actor_id is None
    again = client.post(SWEEP, headers=admin_headers).json()["data"]
    assert (again["stale_blocked_flagged"], again["notifications_sent"]) == (0, 0)


def test_an_approval_within_three_days_of_the_organisation_s_own_day(client, db_session, set_profile, bo, admin_headers, freeze):
    set_profile(timezone="Asia/Tokyo")
    freeze(datetime(2026, 9, 30, 16, 0, tzinfo=timezone.utc))  # 1 October in Tokyo
    due = {"passed": date(2026, 9, 30), "today": date(2026, 10, 1), "third": date(2026, 10, 4), "later": date(2026, 10, 5)}
    add(db_session, *(Task(title=title, owner_id=bo.id, approval_due=day, approval_needed="Budget" if title == "third" else "") for title, day in due.items()))
    add(db_session, Task(title="done", owner_id=bo.id, approval_due=due["today"], status=TaskStatus.done))
    assert client.post(SWEEP, headers=admin_headers).json()["data"]["notifications_sent"] == 2
    assert told(db_session, bo.id) == ["Approval due 2026-10-01: today", "Budget due 2026-10-04: third"]


def test_an_overdue_key_is_noted_once_a_day(client, db_session, bo, admin_headers):
    key = add(db_session, WarehouseKey(label="Main door"))
    yesterday = date.today() - timedelta(days=2)
    add(db_session, KeyIssue(key_id=key.id, holder="Alex", issued_by_id=bo.id, due_back=yesterday),
        KeyIssue(key_id=key.id, holder="Sam", issued_by_id=bo.id, due_back=yesterday, returned_at=datetime.now(timezone.utc)))
    assert client.post(SWEEP, headers=admin_headers).json()["data"]["overdue_keys_posted"] == 1
    assert client.post(SWEEP, headers=admin_headers).json()["data"]["overdue_keys_posted"] == 0


MANILA = ZoneInfo("Asia/Manila")
READY, MISSING = "Week 39 ticket digest is ready to review and send", "Week 39 digest: last week's exports aren't uploaded yet"


def tickets(db, user, dataset: str, last: datetime):
    batch = add(db, TicketBatch(filename="x.xlsx", dataset=dataset, uploaded_by_id=user.id))
    add(db, TicketRow(batch_id=batch.id, number="1", opened=last))


@pytest.mark.parametrize(("incidents", "walk_ups", "text"), [
    (None, None, MISSING), (datetime(2026, 9, 25), None, MISSING), (datetime(2026, 9, 27, 22), None, READY),
    (datetime(2026, 9, 27, 22), datetime(2026, 9, 25, 17), READY),  # the counter closes at weekends
    (datetime(2026, 9, 27, 22), datetime(2026, 9, 24, 17), MISSING),
])
def test_the_weekly_digest(client, db_session, set_profile, freeze, admin_headers, bo, incidents, walk_ups, text):
    set_profile(timezone="Asia/Manila")
    manager = make_user(db_session, "mgr@example.com", role=Role.manager)
    make_user(db_session, "gone@example.com", role=Role.manager, status=UserStatus.disabled)
    for dataset, last in (("incident", incidents), ("interaction", walk_ups)):
        if last:
            tickets(db_session, bo, dataset, last.replace(tzinfo=timezone.utc))
    freeze(datetime(2026, 9, 28, 0, 30, tzinfo=MANILA))  # Monday there, still Sunday in UTC
    assert client.post(SWEEP, headers=admin_headers).json()["data"]["digest_notified"] == 2
    assert (told(db_session, manager.id), told(db_session, bo.id)) == ([text], [])
    freeze(datetime(2026, 10, 4, 23, 59, tzinfo=MANILA))
    assert client.post(SWEEP, headers=admin_headers).json()["data"]["digest_notified"] == 0
    freeze(datetime(2026, 10, 5, 0, 0, tzinfo=MANILA))
    assert client.post(SWEEP, headers=admin_headers).json()["data"]["digest_notified"] == 2


def test_times_have_the_form_that_the_pages_read(client, db_session, bo, bo_headers):
    add(db_session, Notification(user_id=bo.id, kind=NotificationKind.comment, text="x"))
    [item] = client.get(LIST, headers=bo_headers).json()["data"]["items"]
    assert re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{6})?\+00:00", item["created_at"])
