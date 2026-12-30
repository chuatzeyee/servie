"""Two at the same moment. Each test lets somebody else hold what the request is about to change, in a
transaction of their own that is not finished: the request has to wait, and then see what they did.
The bursts at the end send real requests together; with one database connection for each worker they
wait for each other anyway, so run them with DB_CONNECTIONS=6 in hosted/.local/<name>.env as well."""

from __future__ import annotations

import threading
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager

import psycopg
import pytest

from app import clock
from app.models import ActionItem, AuditLog, Huddle, HuddleItem, KeyIssue, LeaveEntry, Notification, Task, TaskCategory, TaskDependency, WarehouseKey
from harness.stack import api_address, owner
from tests.conftest import make_user

WAITING = """select count(*) from pg_locks l join pg_stat_activity a using (pid)
             where not l.granted and a.usename = 'servie_api' and pg_blocking_pids(l.pid) && array[%s::int]"""


@pytest.fixture()
def other(organisation):
    """Somebody else's transaction in the same organisation."""
    with psycopg.connect(api_address(organisation.id)) as connection:
        yield connection


@pytest.fixture()
def task(client, db_session, admin_headers):
    db_session.add(TaskCategory(key="other", name="Other"))  # the one that the app picks by itself
    db_session.commit()
    made = client.post("/api/tasks", json={"title": "Check", "category": "other", "recurring": "weekly"}, headers=admin_headers)
    assert made.status_code == 201, made.text
    return made.json()["data"]


@contextmanager
def held_up(other, send):
    """Sends a request that has to wait for `other`, which commits once it does. Yields its answers."""
    answers = []
    thread = threading.Thread(target=lambda: answers.append(send()))
    thread.start()
    until = time.monotonic() + 20
    while not owner().execute(WAITING, (other.info.backend_pid,)).fetchone()[0]:
        assert thread.is_alive(), f"it did not wait: {answers[0].status_code} {answers[0].text}"
        assert time.monotonic() < until, "it never reached the lock"
        time.sleep(0.02)
    other.commit()
    thread.join(30)
    yield answers


def test_a_task_that_somebody_else_has_just_finished_gets_one_successor(client, db_session, admin_headers, other, task):
    other.execute("update tasks set status = 'done' where id = %s", (task["id"],))
    other.execute("insert into audit_logs (action, entity_type, entity_id, detail) values ('recurring_spawn', 'task', 0, %s)", (f'{{"from": {task["id"]}}}',))
    with held_up(other, lambda: client.patch(f"/api/tasks/{task['id']}/status", json={"status": "done"}, headers=admin_headers)) as [answer]:
        assert answer.status_code == 200
    assert db_session.query(Task).count() == 1


@pytest.mark.parametrize(("method", "part", "body"), [
    ("GET", "", None), ("PATCH", "", {"title": "x"}), ("PATCH", "/status", {"status": "done"}), ("DELETE", "", None), ("POST", "/comments", {"body": "x"}),
    ("PUT", "/checklist", [{"text": "x"}]), ("PUT", "/milestones", [{"label": "x"}]), ("POST", "/dependencies", {"depends_on_id": 0}),
])
def test_a_task_that_is_being_deleted_is_gone(client, db_session, admin_headers, other, task, method, part, body):
    other.execute("delete from tasks where id = %s", (task["id"],))
    send = lambda: client.request(method, f"/api/tasks/{task['id']}{part}", json=body, headers=admin_headers)  # noqa: E731
    if method == "GET":  # a reader never waits
        assert send().status_code == 200
        return
    with held_up(other, send) as [answer]:
        assert (answer.status_code, answer.json()["detail"]) == (404, "Task not found")
    assert db_session.query(Task).count() == 0


@pytest.mark.parametrize("change", ["new", "changed", "none given", "action item", "recurring"])
def test_a_category_that_is_being_deleted_is_not_used(client, db_session, admin_headers, other, task, change):
    huddle = Huddle(title="H", created_by_id=task["owner"]["id"])
    db_session.add(huddle)
    db_session.flush()
    item = ActionItem(huddle_id=huddle.id, text="Call")
    db_session.add(item)
    db_session.commit()
    key = "projects" if change in ("new", "changed") else "other"
    other.execute("delete from task_categories where key = %s", (key,))
    method, path, body = {
        "new": ("POST", "/api/tasks", {"title": "x", "category": key}), "changed": ("PATCH", f"/api/tasks/{task['id']}", {"category": key}),
        "none given": ("POST", "/api/tasks", {"title": "x"}), "action item": ("POST", f"/api/huddles/action-items/{item.id}/to-task", None),
        "recurring": ("PATCH", f"/api/tasks/{task['id']}/status", {"status": "done"}),
    }[change]
    with held_up(other, lambda: client.request(method, path, json=body, headers=admin_headers)) as [answer]:
        if change in ("new", "changed"):
            assert (answer.status_code, answer.json()["detail"]) == (422, "Unknown category")
        else:
            assert answer.status_code < 300, answer.text
            assert db_session.query(Task).order_by(Task.id.desc()).first().category == ""


def test_two_dependencies_that_would_close_a_loop_together(client, db_session, admin_headers, other, organisation, task):
    second = client.post("/api/tasks", json={"title": "Second"}, headers=admin_headers).json()["data"]
    other.execute("select pg_advisory_xact_lock(hashtextextended('servie dependencies ' || servie.current_org(), 0))")
    other.execute("insert into task_dependencies (task_id, depends_on_id) values (%s, %s)", (second["id"], task["id"]))
    with held_up(other, lambda: client.post(f"/api/tasks/{task['id']}/dependencies", json={"depends_on_id": second["id"]}, headers=admin_headers)) as [answer]:
        assert (answer.status_code, answer.json()["detail"]) == (400, "That would make the tasks wait for each other. Choose another task")


def test_an_action_item_becomes_one_task(client, db_session, admin_headers, other, task):
    huddle = Huddle(title="H", created_by_id=task["owner"]["id"])
    db_session.add(huddle)
    db_session.flush()
    item = ActionItem(huddle_id=huddle.id, text="Call")
    db_session.add(item)
    db_session.commit()
    other.execute("update action_items set converted_task_id = %s where id = %s", (task["id"], item.id))
    with held_up(other, lambda: client.post(f"/api/huddles/action-items/{item.id}/to-task", headers=admin_headers)) as [answer]:
        assert answer.status_code == 409
    assert db_session.query(Task).count() == 1


def test_what_is_added_to_an_agenda_goes_after_what_somebody_else_adds(client, db_session, admin_headers, other):
    huddle = client.post("/api/huddles", json={"title": "H"}, headers=admin_headers).json()["data"]["id"]
    other.execute("select 1 from huddles where id = %s for no key update", (huddle,))
    other.execute("insert into huddle_items (huddle_id, title) values (%s, 'first')", (huddle,))
    with held_up(other, lambda: client.post(f"/api/huddles/{huddle}/items", json={"title": "second"}, headers=admin_headers)) as [answer]:
        assert [(i["title"], i["position"]) for i in answer.json()["data"]["items"]] == [("first", 0), ("second", 1)]


@pytest.mark.parametrize("method", ["POST", "PUT"])
def test_leave_that_overlaps_what_is_being_reported(client, db_session, admin_headers, other, method):
    me = client.get("/api/users/me", headers=admin_headers).json()["data"]["id"]
    body = {"leave_type": "annual", "start_date": "2026-08-03", "end_date": "2026-08-04"}
    mine = client.post("/api/leave", json={**body, "start_date": "2026-07-01", "end_date": "2026-07-01"}, headers=admin_headers).json()["data"]["id"]
    other.execute("select 1 from users where id = %s for no key update", (me,))
    other.execute("insert into leave_entries (user_id, leave_type, start_date, end_date) values (%s, 'medical', '2026-08-04', '2026-08-04')", (me,))
    path = "/api/leave" if method == "POST" else f"/api/leave/{mine}"
    with held_up(other, lambda: client.request(method, path, json=body, headers=admin_headers)) as [answer]:
        assert answer.status_code == 409
    assert db_session.query(LeaveEntry).count() == 2


def together(count: int, send) -> list[int]:
    with ThreadPoolExecutor(count) as pool:
        return sorted(answer.status_code for answer in pool.map(send, range(count)))


def test_bursts(client, db_session, admin_headers, task):
    """Everything at once, and nothing twice."""
    post = lambda path, body=None: client.post(path, json=body, headers=admin_headers)  # noqa: E731
    tasks = [task["id"], *(post("/api/tasks", {"title": f"T{n}", "status": "blocked"}).json()["data"]["id"] for n in range(5))]
    huddle = post("/api/huddles", {"title": "H"}).json()["data"]["id"]
    action = post(f"/api/huddles/{huddle}/action-items", {"text": "Call"}).json()["data"]["id"]
    day = {"leave_type": "annual", "start_date": "2026-08-03", "end_date": "2026-08-04"}

    assert together(6, lambda _: post("/api/leave", day)) == [201] + [409] * 5
    assert together(6, lambda _: post(f"/api/huddles/{huddle}/agenda/auto")) == [200] * 6
    assert together(6, lambda n: post(f"/api/huddles/{huddle}/items", {"title": str(n)})) == [201] * 6
    assert together(6, lambda _: post(f"/api/huddles/action-items/{action}/to-task")) == [201] + [409] * 5
    assert together(6, lambda n: post(f"/api/tasks/{tasks[n]}/dependencies", {"depends_on_id": tasks[(n + 1) % 6]})) == [201] * 5 + [400]
    assert set(together(6, lambda _: client.patch(f"/api/tasks/{task['id']}", json={"status": "done"}, headers=admin_headers))) == {200}

    db_session.expire_all()
    assert sorted(i.position for i in db_session.query(HuddleItem)) == list(range(11))  # five blocked tasks and six by hand
    assert db_session.query(AuditLog).filter_by(action="recurring_spawn").count() == 1
    assert (db_session.query(Task).count(), db_session.query(TaskDependency).count()) == (8, 5)


def test_two_sweeps_tell_nobody_twice(client, db_session, admin_headers, other):
    bo = make_user(db_session, "bo@example.com")
    key = WarehouseKey(label="Main door")
    db_session.add_all([key, *(Task(title=f"T{n}", owner_id=bo.id, approval_due=clock.today()) for n in range(5))])
    db_session.flush()
    db_session.add(KeyIssue(key_id=key.id, holder="Sam", issued_by_id=bo.id, due_back=clock.today().replace(year=2025)))
    db_session.commit()
    assert set(together(6, lambda _: client.post("/api/notifications/sweep", headers=admin_headers))) == {200}
    db_session.expire_all()
    assert db_session.query(Notification).filter_by(user_id=bo.id).count() == 5
    assert db_session.query(AuditLog).filter_by(action="key_overdue_posted").count() == 1
    other.execute("select pg_advisory_xact_lock(hashtextextended('servie sweep ' || servie.current_org(), 0))")
    with held_up(other, lambda: client.post("/api/notifications/sweep", headers=admin_headers)) as [answer]:
        assert answer.json()["data"]["notifications_sent"] == 0
