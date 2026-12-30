"""Tests for workload, notifications, automations, recurring, dependencies, intake, activity."""

from datetime import timedelta

from app import clock
from app.models import utcnow
from tests.conftest import auth_headers, login, make_user


def _task(client, headers, **over):
    body = {"title": "T", **over}
    r = client.post("/api/tasks", json=body, headers=headers)
    assert r.status_code == 201, r.text
    return r.json()["data"]


# ---------- workload ----------


def test_workload_counts(client, db_session, engineer_headers, manager_headers):
    omar_id = client.get("/api/users/me", headers=manager_headers).json()["data"]["id"]
    yesterday = (clock.today() - timedelta(days=1)).isoformat()
    tomorrow = (clock.today() + timedelta(days=1)).isoformat()
    _task(client, engineer_headers, title="Mine overdue", end_date=yesterday)
    _task(client, engineer_headers, title="Mine due week", end_date=tomorrow)
    _task(client, engineer_headers, title="Shared", collaborator_ids=[omar_id], status="blocked")

    cells = client.get("/api/workload", headers=engineer_headers).json()["data"]
    eng = next(c for c in cells if c["user"]["email"] == "eng@example.com")
    mgr = next(c for c in cells if c["user"]["email"] == "manager@example.com")
    assert eng["open_count"] == 3
    assert eng["overdue"] == 1
    assert eng["due_week"] == 1
    assert eng["blocked"] == 1
    # collaborator counts the shared task too
    assert mgr["open_count"] == 1
    assert mgr["blocked"] == 1


# ---------- notifications ----------


def test_collaborator_gets_assigned_notification(client, db_session, engineer_headers):
    omar = make_user(db_session, "omar@example.com")
    _task(client, engineer_headers, title="With Omar", collaborator_ids=[omar.id])
    omar_headers = {"Authorization": f"Bearer {login(client, 'omar@example.com')}"}
    data = client.get("/api/notifications", headers=omar_headers).json()["data"]
    assert data["unread"] == 1
    assert data["items"][0]["kind"] == "assigned"
    assert "With Omar" in data["items"][0]["text"]


def test_comment_notifies_owner_not_author(client, db_session, engineer_headers, manager_headers):
    task = _task(client, engineer_headers, title="Commented")
    client.post(
        f"/api/tasks/{task['id']}/comments", json={"body": "manager says hi"}, headers=manager_headers
    )
    # owner notified
    data = client.get("/api/notifications", headers=engineer_headers).json()["data"]
    assert any(n["kind"] == "comment" for n in data["items"])
    # author NOT notified about own comment
    mgr_data = client.get("/api/notifications", headers=manager_headers).json()["data"]
    assert not any(n["kind"] == "comment" for n in mgr_data["items"])


def test_mention_notification(client, db_session, engineer_headers, manager_headers):
    make_user(db_session, "felix@example.com", name="Felix Moreau")
    task = _task(client, engineer_headers, title="Mention test")
    client.post(
        f"/api/tasks/{task['id']}/comments",
        json={"body": "need @felix to check the rack"},
        headers=engineer_headers,
    )
    felix_headers = {"Authorization": f"Bearer {login(client, 'felix@example.com')}"}
    data = client.get("/api/notifications", headers=felix_headers).json()["data"]
    assert any(n["kind"] == "mention" for n in data["items"])


def test_mark_read_flow(client, db_session, engineer_headers):
    omar = make_user(db_session, "omar@example.com")
    _task(client, engineer_headers, title="N1", collaborator_ids=[omar.id])
    _task(client, engineer_headers, title="N2", collaborator_ids=[omar.id])
    omar_headers = {"Authorization": f"Bearer {login(client, 'omar@example.com')}"}
    data = client.get("/api/notifications", headers=omar_headers).json()["data"]
    assert data["unread"] == 2
    nid = data["items"][0]["id"]
    client.post(f"/api/notifications/{nid}/read", headers=omar_headers)
    assert client.get("/api/notifications", headers=omar_headers).json()["data"]["unread"] == 1
    client.post("/api/notifications/read-all", headers=omar_headers)
    assert client.get("/api/notifications", headers=omar_headers).json()["data"]["unread"] == 0


def test_cannot_read_others_notification(client, db_session, engineer_headers, manager_headers):
    omar = make_user(db_session, "omar@example.com")
    _task(client, engineer_headers, title="Private", collaborator_ids=[omar.id])
    omar_headers = {"Authorization": f"Bearer {login(client, 'omar@example.com')}"}
    nid = client.get("/api/notifications", headers=omar_headers).json()["data"]["items"][0]["id"]
    # manager marks omar's notification read: silently no-ops (scoped update)
    client.post(f"/api/notifications/{nid}/read", headers=manager_headers)
    assert client.get("/api/notifications", headers=omar_headers).json()["data"]["unread"] == 1


# ---------- recurring ----------


def test_recurring_done_spawns_next(client, db_session, engineer_headers):
    monday = clock.today().isoformat()
    due = (clock.today() + timedelta(days=2)).isoformat()
    task = _task(
        client, engineer_headers, title="Team Chats", recurring="weekly",
        start_date=monday, end_date=due,
    )
    client.patch(f"/api/tasks/{task['id']}/status", json={"status": "done"}, headers=engineer_headers)
    tasks = client.get("/api/tasks?q=Team Chats", headers=engineer_headers).json()["data"]
    assert len(tasks) == 2
    spawned = next(t for t in tasks if t["id"] != task["id"])
    assert spawned["status"] == "backlog"
    assert spawned["recurring"] == "weekly"
    expected = (clock.today() + timedelta(days=9)).isoformat()
    assert spawned["end_date"] == expected


def test_non_recurring_done_does_not_spawn(client, db_session, engineer_headers):
    task = _task(client, engineer_headers, title="One off")
    client.patch(f"/api/tasks/{task['id']}/status", json={"status": "done"}, headers=engineer_headers)
    tasks = client.get("/api/tasks?q=One off", headers=engineer_headers).json()["data"]
    assert len(tasks) == 1


def test_recurring_done_twice_spawns_once_per_transition(client, db_session, engineer_headers):
    task = _task(client, engineer_headers, title="Weekly rec", recurring="weekly")
    client.patch(f"/api/tasks/{task['id']}/status", json={"status": "done"}, headers=engineer_headers)
    # setting done again while already done must not spawn another
    client.patch(f"/api/tasks/{task['id']}/status", json={"status": "done"}, headers=engineer_headers)
    tasks = client.get("/api/tasks?q=Weekly rec", headers=engineer_headers).json()["data"]
    assert len(tasks) == 2


# ---------- automations sweep ----------


def test_sweep_flags_stale_blocked(client, db_session, engineer_headers, manager_headers):
    import sqlalchemy as sa
    from app.models import AuditLog, Task as TaskModel

    task = _task(client, engineer_headers, title="Stuck", status="blocked")
    # backdate the task and its status audit by 8 days
    db_session.execute(
        sa.update(TaskModel)
        .where(TaskModel.id == task["id"])
        .values(updated_at=utcnow() - timedelta(days=8))
    )
    db_session.execute(
        sa.update(AuditLog)
        .where(AuditLog.entity_type == "task", AuditLog.entity_id == task["id"])
        .values(at=utcnow() - timedelta(days=8))
    )
    db_session.commit()
    result = client.post("/api/notifications/sweep", headers=manager_headers).json()["data"]
    assert result["stale_blocked_flagged"] == 1
    got = client.get(f"/api/tasks/{task['id']}", headers=engineer_headers).json()["data"]
    assert got["raise_at_huddle"] is True
    # idempotent within the same day
    again = client.post("/api/notifications/sweep", headers=manager_headers).json()["data"]
    assert again["stale_blocked_flagged"] == 0
    assert again["notifications_sent"] == 0


def test_sweep_notifies_approval_due_soon(client, db_session, engineer_headers, manager_headers):
    soon = (clock.today() + timedelta(days=2)).isoformat()
    _task(client, engineer_headers, title="Approval near", approval_needed="Budget owner", approval_due=soon)
    client.post("/api/notifications/sweep", headers=manager_headers)
    data = client.get("/api/notifications", headers=engineer_headers).json()["data"]
    assert any(n["kind"] == "approval_due" for n in data["items"])


def test_sweep_requires_manager(client, db_session, engineer_headers):
    assert client.post("/api/notifications/sweep", headers=engineer_headers).status_code == 403


# ---------- dependencies ----------


def test_dependency_lifecycle(client, db_session, engineer_headers):
    a = _task(client, engineer_headers, title="A")
    b = _task(client, engineer_headers, title="B")
    r = client.post(
        f"/api/tasks/{a['id']}/dependencies", json={"depends_on_id": b["id"]}, headers=engineer_headers
    )
    assert r.status_code == 201
    deps = client.get(f"/api/tasks/{a['id']}/dependencies", headers=engineer_headers).json()["data"]
    assert deps["blocked_by"][0]["depends_on"]["title"] == "B"
    rev = client.get(f"/api/tasks/{b['id']}/dependencies", headers=engineer_headers).json()["data"]
    assert rev["blocks"][0]["task"]["title"] == "A"

    dep_id = deps["blocked_by"][0]["id"]
    assert client.delete(
        f"/api/tasks/{a['id']}/dependencies/{dep_id}", headers=engineer_headers
    ).status_code == 200


def test_dependency_rejects_self_and_cycle(client, db_session, engineer_headers):
    a = _task(client, engineer_headers, title="A")
    b = _task(client, engineer_headers, title="B")
    c = _task(client, engineer_headers, title="C")
    assert client.post(
        f"/api/tasks/{a['id']}/dependencies", json={"depends_on_id": a["id"]}, headers=engineer_headers
    ).status_code == 400
    client.post(f"/api/tasks/{a['id']}/dependencies", json={"depends_on_id": b["id"]}, headers=engineer_headers)
    client.post(f"/api/tasks/{b['id']}/dependencies", json={"depends_on_id": c["id"]}, headers=engineer_headers)
    # c -> a would close the loop a -> b -> c -> a
    r = client.post(
        f"/api/tasks/{c['id']}/dependencies", json={"depends_on_id": a["id"]}, headers=engineer_headers
    )
    assert r.status_code == 400
    assert "wait for each other" in r.json()["detail"]


def test_duplicate_dependency_conflict(client, db_session, engineer_headers):
    a = _task(client, engineer_headers, title="A")
    b = _task(client, engineer_headers, title="B")
    client.post(f"/api/tasks/{a['id']}/dependencies", json={"depends_on_id": b["id"]}, headers=engineer_headers)
    r = client.post(
        f"/api/tasks/{a['id']}/dependencies", json={"depends_on_id": b["id"]}, headers=engineer_headers
    )
    assert r.status_code == 409


# ---------- intake ----------


def test_intake_submit_public_no_auth(client, db_session, admin_headers):
    r = client.post(
        "/api/intake",
        json={
            "requester_name": "Sam Sample",
            "requester_email": "user@example.com",
            "location": "Block B 3-05",
            "summary": "Set up 3 laptops for new joiners",
            "detail": "Need by next week",
        },
    )
    assert r.status_code == 201


def test_intake_accept_creates_task(client, db_session, engineer_headers, admin_headers):
    client.post(
        "/api/intake",
        json={
            "requester_name": "Alex Sample",
            "requester_email": "alex@example.com",
            "summary": "Remote desktop does not connect",
        },
    )
    # admin was notified (fan-out is bounded to admins, not all managers)
    data = client.get("/api/notifications", headers=admin_headers).json()["data"]
    assert any(n["kind"] == "request_new" for n in data["items"])

    reqs = client.get("/api/intake?status_filter=new", headers=engineer_headers).json()["data"]
    assert len(reqs) == 1
    rid = reqs[0]["id"]
    r = client.post(f"/api/intake/{rid}/accept", headers=engineer_headers)
    assert r.status_code == 201
    task_id = r.json()["data"]["task_id"]
    task = client.get(f"/api/tasks/{task_id}", headers=engineer_headers).json()["data"]
    assert task["category"] == ""  # the starter list has no `request`
    assert "alex@example.com" in task["description"]
    # double accept blocked
    assert client.post(f"/api/intake/{rid}/accept", headers=engineer_headers).status_code == 409


def test_intake_assistant_cannot_accept(client, db_session, assistant_headers):
    client.post(
        "/api/intake",
        json={"requester_name": "X", "requester_email": "x@example.com", "summary": "S"},
    )
    reqs = client.get("/api/intake", headers=assistant_headers).json()["data"]
    assert client.post(
        f"/api/intake/{reqs[0]['id']}/accept", headers=assistant_headers
    ).status_code == 403


def test_intake_decline(client, db_session, engineer_headers):
    client.post(
        "/api/intake",
        json={"requester_name": "X", "requester_email": "x@example.com", "summary": "Spam"},
    )
    rid = client.get("/api/intake?status_filter=new", headers=engineer_headers).json()["data"][0]["id"]
    assert client.post(f"/api/intake/{rid}/decline", headers=engineer_headers).status_code == 200
    assert client.post(f"/api/intake/{rid}/decline", headers=engineer_headers).status_code == 409


# ---------- activity ----------


def test_task_activity_log(client, db_session, engineer_headers):
    task = _task(client, engineer_headers, title="Audited")
    client.patch(f"/api/tasks/{task['id']}/status", json={"status": "in_progress"}, headers=engineer_headers)
    client.patch(f"/api/tasks/{task['id']}", json={"priority": "high"}, headers=engineer_headers)
    rows = client.get(f"/api/tasks/{task['id']}/activity", headers=engineer_headers).json()["data"]
    actions = [r["action"] for r in rows]
    assert "create_task" in actions
    assert "task_status" in actions
    assert "update_task" in actions
    assert rows[0]["actor"]["email"] == "eng@example.com"


# ---------- review-fix regressions ----------


def test_generic_patch_status_spawns_recurring(client, db_session, engineer_headers):
    """PATCH /tasks/{id} with status=done must spawn the next occurrence, like /status."""
    task = _task(client, engineer_headers, title="Weekly via patch", recurring="weekly")
    client.patch(f"/api/tasks/{task['id']}", json={"status": "done"}, headers=engineer_headers)
    tasks = client.get("/api/tasks?q=Weekly via patch", headers=engineer_headers).json()["data"]
    assert len(tasks) == 2


def test_generic_patch_status_notifies_collaborators(client, db_session, engineer_headers):
    omar = make_user(db_session, "omar@example.com")
    task = _task(client, engineer_headers, title="Notify via patch", collaborator_ids=[omar.id])
    # clear the assignment notification first
    omar_headers = {"Authorization": f"Bearer {login(client, 'omar@example.com')}"}
    client.post("/api/notifications/read-all", headers=omar_headers)
    client.patch(f"/api/tasks/{task['id']}", json={"status": "in_progress"}, headers=engineer_headers)
    data = client.get("/api/notifications", headers=omar_headers).json()["data"]
    assert any(n["kind"] == "status_change" for n in data["items"])


def test_recurring_reopen_redone_no_duplicate(client, db_session, engineer_headers):
    task = _task(client, engineer_headers, title="Rec dedup", recurring="weekly")
    client.patch(f"/api/tasks/{task['id']}/status", json={"status": "done"}, headers=engineer_headers)
    client.patch(f"/api/tasks/{task['id']}/status", json={"status": "backlog"}, headers=engineer_headers)
    client.patch(f"/api/tasks/{task['id']}/status", json={"status": "done"}, headers=engineer_headers)
    tasks = client.get("/api/tasks?q=Rec dedup", headers=engineer_headers).json()["data"]
    assert len(tasks) == 2  # original + exactly one spawn


def test_recurring_clone_carries_collaborators_and_checklist(client, db_session, engineer_headers):
    omar = make_user(db_session, "omar@example.com")
    task = _task(
        client, engineer_headers, title="Rec full", recurring="weekly",
        collaborator_ids=[omar.id], tags=["ops"],
        checklist=[{"text": "step 1", "done": True}],
    )
    client.patch(f"/api/tasks/{task['id']}/status", json={"status": "done"}, headers=engineer_headers)
    tasks = client.get("/api/tasks?q=Rec full", headers=engineer_headers).json()["data"]
    spawned = next(t for t in tasks if t["id"] != task["id"])
    assert [c["email"] for c in spawned["collaborators"]] == ["omar@example.com"]
    assert "ops" in spawned["tags"]
    assert len(spawned["checklist"]) == 1
    assert spawned["checklist"][0]["done"] is False  # reset for the new cycle


def test_monthly_recurrence_lands_on_calendar_month(client, db_session, engineer_headers):
    task = _task(
        client, engineer_headers, title="Monthly", recurring="monthly", end_date="2026-01-31"
    )
    client.patch(f"/api/tasks/{task['id']}/status", json={"status": "done"}, headers=engineer_headers)
    tasks = client.get("/api/tasks?q=Monthly", headers=engineer_headers).json()["data"]
    spawned = next(t for t in tasks if t["id"] != task["id"])
    # Jan 31 + 1 month clamps to Feb 28, not Mar 2/3
    assert spawned["end_date"] == "2026-02-28"


def test_mention_regex_trailing_punctuation(client, db_session, engineer_headers):
    make_user(db_session, "felix@example.com", name="Felix Moreau")
    task = _task(client, engineer_headers, title="Punct")
    client.post(
        f"/api/tasks/{task['id']}/comments",
        json={"body": "thanks @felix."},
        headers=engineer_headers,
    )
    felix_headers = {"Authorization": f"Bearer {login(client, 'felix@example.com')}"}
    data = client.get("/api/notifications", headers=felix_headers).json()["data"]
    assert any(n["kind"] == "mention" for n in data["items"])


def test_mention_no_midstring_false_positive(client, db_session, engineer_headers):
    make_user(db_session, "omar@example.com", name="Omar Tan")
    task = _task(client, engineer_headers, title="Email in body")
    client.post(
        f"/api/tasks/{task['id']}/comments",
        json={"body": "forward to admin@omar for review"},  # not a mention of Omar
        headers=engineer_headers,
    )
    omar_headers = {"Authorization": f"Bearer {login(client, 'omar@example.com')}"}
    data = client.get("/api/notifications", headers=omar_headers).json()["data"]
    assert not any(n["kind"] == "mention" for n in data["items"])


def test_stale_blocked_renotifies_next_day(client, db_session, engineer_headers, manager_headers):
    """The sweep's own raise_at_huddle write must not reset the staleness clock."""
    import sqlalchemy as sa
    from app.models import AuditLog, Task as TaskModel

    task = _task(client, engineer_headers, title="Long stuck", status="blocked")
    # backdate both the task and its status audit by 8 days
    db_session.execute(
        sa.update(TaskModel).where(TaskModel.id == task["id"]).values(
            updated_at=utcnow() - timedelta(days=8)
        )
    )
    db_session.execute(
        sa.update(AuditLog)
        .where(AuditLog.entity_type == "task", AuditLog.entity_id == task["id"])
        .values(at=utcnow() - timedelta(days=8))
    )
    db_session.commit()

    day1 = client.post("/api/notifications/sweep", headers=manager_headers).json()["data"]
    assert day1["notifications_sent"] >= 1

    # simulate "next day": backdate today's notification so it is no longer "today"
    from app.models import Notification

    db_session.execute(
        sa.update(Notification)
        .where(Notification.kind == "stale_blocked")
        .values(created_at=utcnow() - timedelta(days=1))
    )
    db_session.commit()

    day2 = client.post("/api/notifications/sweep", headers=manager_headers).json()["data"]
    # still blocked and still stale (audit time unchanged) -> re-notifies
    assert day2["notifications_sent"] >= 1
