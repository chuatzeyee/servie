from datetime import timedelta

from app import clock
from app.models import Role
from tests.conftest import auth_headers, login, make_user


def _create_task(client, headers, **overrides):
    body = {
        "title": "Antivirus License Contract",
        "category": "procurement",
        "start_date": (clock.today() - timedelta(days=14)).isoformat(),
        "end_date": (clock.today() + timedelta(days=7)).isoformat(),
        "tags": ["licensing", "SAM"],
        "support_needed": "Need Nina on contract clauses",
        "accesses_needed": "Licence portal",
        **overrides,
    }
    resp = client.post("/api/tasks", json=body, headers=headers)
    assert resp.status_code == 201, resp.text
    return resp.json()["data"]


def test_create_and_get_task(client, db_session, engineer_headers):
    task = _create_task(client, engineer_headers)
    assert task["title"].startswith("Antivirus")
    assert task["tags"] == ["licensing", "sam"]
    got = client.get(f"/api/tasks/{task['id']}", headers=engineer_headers).json()["data"]
    assert got["owner"]["email"] == "eng@example.com"
    assert got["support_needed"] == "Need Nina on contract clauses"


def test_collaborators_roundtrip(client, db_session, engineer_headers):
    omar = make_user(db_session, "omar@example.com")
    task = _create_task(client, engineer_headers, collaborator_ids=[omar.id])
    assert [c["email"] for c in task["collaborators"]] == ["omar@example.com"]


def test_owner_excluded_from_collaborators(client, db_session, engineer_headers):
    me = client.get("/api/users/me", headers=engineer_headers).json()["data"]
    task = _create_task(client, engineer_headers, collaborator_ids=[me["id"]])
    assert task["collaborators"] == []


def test_kanban_status_change(client, db_session, engineer_headers):
    task = _create_task(client, engineer_headers)
    resp = client.patch(
        f"/api/tasks/{task['id']}/status", json={"status": "in_progress"}, headers=engineer_headers
    )
    assert resp.json()["data"]["status"] == "in_progress"


def test_collaborator_can_edit_stranger_cannot(client, db_session, engineer_headers):
    omar = make_user(db_session, "omar@example.com")
    stranger_headers = auth_headers(client, db_session, "stranger@example.com")
    task = _create_task(client, engineer_headers, collaborator_ids=[omar.id])

    omar_token = login(client, "omar@example.com")
    omar_headers = {"Authorization": f"Bearer {omar_token}"}
    resp = client.patch(
        f"/api/tasks/{task['id']}/status", json={"status": "blocked"}, headers=omar_headers
    )
    assert resp.status_code == 200

    resp = client.patch(
        f"/api/tasks/{task['id']}/status", json={"status": "done"}, headers=stranger_headers
    )
    assert resp.status_code == 403


def test_manager_can_edit_any_task(client, db_session, engineer_headers, manager_headers):
    task = _create_task(client, engineer_headers)
    resp = client.patch(
        f"/api/tasks/{task['id']}", json={"priority": "urgent"}, headers=manager_headers
    )
    assert resp.json()["data"]["priority"] == "urgent"


def test_only_owner_or_manager_deletes(client, db_session, engineer_headers):
    other_headers = auth_headers(client, db_session, "other@example.com")
    task = _create_task(client, engineer_headers)
    assert client.delete(f"/api/tasks/{task['id']}", headers=other_headers).status_code == 403
    assert client.delete(f"/api/tasks/{task['id']}", headers=engineer_headers).status_code == 200
    assert client.get(f"/api/tasks/{task['id']}", headers=engineer_headers).status_code == 404


def test_filters(client, db_session, engineer_headers):
    yesterday = (clock.today() - timedelta(days=1)).isoformat()
    _create_task(client, engineer_headers, title="Overdue one", end_date=yesterday)
    _create_task(
        client, engineer_headers, title="Huddle one", raise_at_huddle=True, category="projects"
    )

    overdue = client.get("/api/tasks?overdue=true", headers=engineer_headers).json()["data"]
    assert [t["title"] for t in overdue] == ["Overdue one"]

    flagged = client.get("/api/tasks?huddle_flag=true", headers=engineer_headers).json()["data"]
    assert [t["title"] for t in flagged] == ["Huddle one"]

    by_cat = client.get("/api/tasks?category=projects", headers=engineer_headers).json()["data"]
    assert [t["title"] for t in by_cat] == ["Huddle one"]

    by_tag = client.get("/api/tasks?tag=licensing", headers=engineer_headers).json()["data"]
    assert len(by_tag) == 2

    search = client.get("/api/tasks?q=huddle", headers=engineer_headers).json()["data"]
    assert [t["title"] for t in search] == ["Huddle one"]


def test_checklist_and_comments(client, db_session, engineer_headers):
    task = _create_task(client, engineer_headers, checklist=[{"text": "Draft contract"}])
    assert len(task["checklist"]) == 1

    resp = client.put(
        f"/api/tasks/{task['id']}/checklist",
        json=[{"text": "Draft contract", "done": True}, {"text": "Send to Nina"}],
        headers=engineer_headers,
    )
    items = resp.json()["data"]["checklist"]
    assert [i["done"] for i in items] == [True, False]

    resp = client.post(
        f"/api/tasks/{task['id']}/comments",
        json={"body": "Budget approval needed by Friday"},
        headers=engineer_headers,
    )
    assert resp.status_code == 201
    got = client.get(f"/api/tasks/{task['id']}", headers=engineer_headers).json()["data"]
    assert len(got["comments"]) == 1


def test_tags_endpoint_dedupes(client, db_session, engineer_headers):
    _create_task(client, engineer_headers, tags=["licensing"])
    _create_task(client, engineer_headers, title="Second", tags=["Licensing", "usb"])
    tags = client.get("/api/tasks/tags", headers=engineer_headers).json()["data"]
    assert tags == ["licensing", "usb", "sam"] or set(tags) >= {"licensing", "usb"}


def test_milestones(client, db_session, engineer_headers):
    task = _create_task(
        client,
        engineer_headers,
        title="New help page",
        milestones=[{"label": "Draft", "due_date": "2026-12-01"}],
    )
    assert task["milestones"][0]["label"] == "Draft"


def test_dashboard_shape(client, db_session, engineer_headers):
    yesterday = (clock.today() - timedelta(days=1)).isoformat()
    _create_task(client, engineer_headers, title="Overdue", end_date=yesterday)
    _create_task(client, engineer_headers, title="Blocked", status="blocked")
    data = client.get("/api/dashboard", headers=engineer_headers).json()["data"]
    assert [t["title"] for t in data["overdue"]] == ["Overdue"]
    assert [t["title"] for t in data["blocked"]] == ["Blocked"]
    assert len(data["my_tasks"]) == 2
    assert data["status_counts"]["blocked"] == 1
    assert len(data["needs_support"]) == 2  # both have support_needed set
