"""The task categories an administrator edits (/api/reference/categories), and the tasks that hold their keys."""

import pytest

from app import pack, starter
from app.models import AppMeta, IntakeRequest, Task, TaskCategory
from app.seed import seed_categories

URL = "/api/reference/categories"
KEYS = ["end-user-support", "projects", "service-desk", "procurement", "policy", "facilities"]


def _categories(client, headers):
    return client.get("/api/reference", headers=headers).json()["data"]["categories"]


def _add(client, headers, name):
    resp = client.post(URL, json={"name": name}, headers=headers)
    assert resp.status_code == 201, resp.text
    return resp.json()["data"]


def _task(client, headers, **more):
    resp = client.post("/api/tasks", json={"title": "Replace the printer", **more}, headers=headers)
    assert resp.status_code == 201, resp.text
    return resp.json()["data"]


def _hold(db_session, task, category):
    """The task holds a category that the list lacks, as after an import."""
    db_session.query(Task).filter(Task.id == task["id"]).update({"category": category})
    db_session.commit()


# ---------- seeding ----------


def test_the_starter_names_and_keys(client, engineer_headers):
    names = ["End User Support", "Projects", "Service Desk", "Procurement", "Policy and Compliance", "Facilities"]
    assert starter.TASK_CATEGORIES == list(zip(KEYS, names, strict=True))
    assert _categories(client, engineer_headers) == [
        {"key": key, "name": name, "sort": i} for i, (key, name) in enumerate(pack.value("TASK_CATEGORIES"))
    ]


def test_seeding_happens_once(client, admin_headers, db_session):
    for key in KEYS:
        assert client.delete(f"{URL}/{key}", headers=admin_headers).status_code == 200
    seed_categories(db_session)
    assert _categories(client, admin_headers) == []


def test_the_first_seeding_lists_every_category_a_task_has(client, engineer_headers, db_session):
    for held in ("lab", "Projects", "projects", "", "lab"):
        _hold(db_session, _task(client, engineer_headers), held)
    db_session.query(TaskCategory).delete()
    db_session.query(AppMeta).filter(AppMeta.key == "categories_seeded").delete()
    db_session.commit()
    seed_categories(db_session)
    rows = _categories(client, engineer_headers)
    # one name cannot be there twice
    assert [(r["key"], r["name"]) for r in rows[6:]] == [("Projects", "Projects 2"), ("lab", "lab")]
    assert [r["key"] for r in rows[:6]] == KEYS and [r["sort"] for r in rows] == list(range(8))


# ---------- the list ----------


def test_a_new_name_leaves_the_key_and_the_tasks_in_place(client, admin_headers, db_session):
    task = _task(client, admin_headers, category="projects")
    before = db_session.get(Task, task["id"]).updated_at
    resp = client.patch(f"{URL}/projects", json={"name": " Big   projects "}, headers=admin_headers)
    assert resp.json()["data"] == {"key": "projects", "name": "Big projects", "sort": 1}
    db_session.expire_all()
    row = db_session.get(Task, task["id"])
    assert (row.category, row.updated_at) == ("projects", before)


def test_an_added_category_goes_last_moves_and_can_be_used(client, admin_headers):
    made = _add(client, admin_headers, "  Audio   visual ")
    assert made == {"key": "audio-visual", "name": "Audio visual", "sort": 6}
    assert _task(client, admin_headers, category="audio-visual")["category"] == "audio-visual"
    assert client.patch(f"{URL}/audio-visual", json={"sort": 0}, headers=admin_headers).status_code == 200
    rows = _categories(client, admin_headers)
    assert [r["key"] for r in rows] == ["audio-visual", *KEYS]
    assert [r["sort"] for r in rows] == list(range(7))
    assert _add(client, admin_headers, "安全")["key"] == "category"


def test_a_name_in_use_is_refused(client, admin_headers):
    for resp in (
        client.post(URL, json={"name": " service  DESK"}, headers=admin_headers),
        client.patch(f"{URL}/projects", json={"name": "Service Desk"}, headers=admin_headers),
    ):
        assert (resp.status_code, resp.json()["detail"]) == (409, "The name Service Desk is already used")


@pytest.mark.parametrize("change", [{"name": " "}, {"name": "x" * 61}, {"name": None}, {"key": "other"}, {"colour": "red"}])
def test_values_that_cannot_be_kept_are_refused(client, admin_headers, change):
    assert client.post(URL, json={"name": "New", **change}, headers=admin_headers).status_code == 422
    assert client.patch(f"{URL}/projects", json=change, headers=admin_headers).status_code == 422


def test_an_unknown_category_cannot_be_changed_or_deleted(client, admin_headers):
    assert client.patch(f"{URL}/nope", json={"name": "X"}, headers=admin_headers).status_code == 404
    assert client.delete(f"{URL}/nope", headers=admin_headers).status_code == 404
    assert client.patch(f"{URL}/projects", json={"sort": None}, headers=admin_headers).status_code == 422


def test_deleting_one_in_use_says_how_many_tasks_have_it(client, admin_headers):
    for many in ("1 task", "2 tasks"):
        _task(client, admin_headers, category="projects")
        resp = client.delete(f"{URL}/projects", headers=admin_headers)
        assert (resp.status_code, resp.json()["detail"]) == (409, f"Used by {many}")
    assert "projects" in [r["key"] for r in _categories(client, admin_headers)]


def test_only_administrators_change_the_list(client, engineer_headers, manager_headers):
    for headers in (engineer_headers, manager_headers):
        assert client.post(URL, json={"name": "New"}, headers=headers).status_code == 403
        assert client.patch(f"{URL}/projects", json={"name": "New"}, headers=headers).status_code == 403
        assert client.delete(f"{URL}/projects", headers=headers).status_code == 403


def test_changes_are_in_the_history(client, admin_headers):
    _add(client, admin_headers, "Events")
    for _ in range(2):  # the second changes nothing
        client.patch(f"{URL}/events", json={"name": "Open days"}, headers=admin_headers)
    client.delete(f"{URL}/events", headers=admin_headers)
    rows = client.get("/api/access/history?kind=org", headers=admin_headers).json()["data"]
    assert [r["action"] for r in rows] == ["org_delete_category", "org_update_category", "org_create_category"]
    assert rows[1]["detail"]["before"]["name"] == "Events" and rows[1]["detail"]["after"]["name"] == "Open days"


# ---------- tasks ----------


def test_an_unknown_category_is_refused(client, engineer_headers):
    task = _task(client, engineer_headers, category="projects")
    for value, detail in (("nope", "Unknown category"), ("x" * 41, None)):
        for resp in (
            client.post("/api/tasks", json={"title": "New", "category": value}, headers=engineer_headers),
            client.patch(f"/api/tasks/{task['id']}", json={"category": value, "status": "done"}, headers=engineer_headers),
        ):
            assert resp.status_code == 422
            assert detail is None or resp.json()["detail"] == detail
    assert client.patch(f"/api/tasks/{task['id']}", json={"category": None}, headers=engineer_headers).status_code == 422
    rows = client.get("/api/tasks", headers=engineer_headers).json()["data"]
    assert [(t["category"], t["status"]) for t in rows] == [("projects", "backlog")]


def test_a_new_task_without_a_category_gets_other_only_when_it_is_listed(client, admin_headers):
    assert _task(client, admin_headers)["category"] == ""
    _add(client, admin_headers, "Other")
    assert _task(client, admin_headers)["category"] == "other"
    assert _task(client, admin_headers, category=None)["category"] == "other"
    assert _task(client, admin_headers, category="")["category"] == ""


def test_a_task_can_lose_its_category(client, engineer_headers):
    task = _task(client, engineer_headers, category="projects")
    resp = client.patch(f"/api/tasks/{task['id']}", json={"category": ""}, headers=engineer_headers)
    assert (resp.status_code, resp.json()["data"]["category"]) == (200, "")


def test_a_task_with_an_unlisted_category_can_be_saved_unchanged(client, engineer_headers, db_session):
    task = _task(client, engineer_headers)
    _hold(db_session, task, "old-lab")
    for body in ({"title": "A"}, {"title": "B", "category": "old-lab"}):
        resp = client.patch(f"/api/tasks/{task['id']}", json=body, headers=engineer_headers)
        assert (resp.status_code, resp.json()["data"]["category"]) == (200, "old-lab")


def test_the_filter_takes_any_value(client, engineer_headers, db_session):
    task = _task(client, engineer_headers)
    _hold(db_session, task, "old-lab")
    found = {
        value: len(client.get("/api/tasks", params={"category": value}, headers=engineer_headers).json()["data"])
        for value in ("old-lab", "projects", "nope", "x" * 500, "")
    }
    assert found == {"old-lab": 1, "projects": 0, "nope": 0, "x" * 500: 0, "": 0}


@pytest.mark.parametrize("listed", [True, False])
def test_an_accepted_request_is_a_request_when_that_is_listed(client, admin_headers, db_session, listed):
    if listed:
        _add(client, admin_headers, "Request")
    db_session.add(IntakeRequest(requester_name="Ana", requester_email="ana@example.com", location="", summary="Mouse", detail=""))
    db_session.commit()
    made = client.post("/api/intake/1/accept", headers=admin_headers)
    assert made.status_code == 201, made.text
    task = client.get(f"/api/tasks/{made.json()['data']['task_id']}", headers=admin_headers).json()["data"]
    assert task["category"] == ("request" if listed else "")


@pytest.mark.parametrize("listed", [True, False])
def test_the_next_of_a_recurring_task_keeps_a_listed_category(client, engineer_headers, db_session, listed):
    task = _task(client, engineer_headers, category="projects", recurring="weekly")
    if not listed:
        _hold(db_session, task, "old-lab")
    client.patch(f"/api/tasks/{task['id']}/status", json={"status": "done"}, headers=engineer_headers)
    rows = client.get("/api/tasks", headers=engineer_headers).json()["data"]
    assert {t["status"]: t["category"] for t in rows} == (
        {"done": "projects", "backlog": "projects"} if listed else {"done": "old-lab", "backlog": ""}
    )


def test_an_action_item_made_a_task_has_a_listed_category(client, admin_headers):
    huddle = client.post("/api/huddles", json={"title": "Weekly"}, headers=admin_headers).json()["data"]
    for wanted in ("", "other"):
        item = client.post(
            f"/api/huddles/{huddle['id']}/action-items", json={"text": "Call the vendor"}, headers=admin_headers
        ).json()["data"]
        made = client.post(f"/api/huddles/action-items/{item['id']}/to-task", headers=admin_headers).json()["data"]
        task = client.get(f"/api/tasks/{made['task_id']}", headers=admin_headers).json()["data"]
        assert task["category"] == wanted
        if not wanted:
            _add(client, admin_headers, "Other")
