"""An administrator of another organisation tries every endpoint of tasks, huddles, leave, workload and
the first page on the numbers of this one's rows: nothing is read, changed or told apart from a number
that does not exist."""

from __future__ import annotations

import json
import re
from datetime import date

import pytest
from sqlalchemy.orm import sessionmaker

from app import clock
from app.db import make_engine
from app.models import (
    ActionItem,
    AuditLog,
    Huddle,
    HuddleItem,
    HuddleMinutes,
    LeaveEntry,
    LeaveType,
    Notification,
    Role,
    Task,
    TaskChecklistItem,
    TaskCollaborator,
    TaskComment,
    TaskDependency,
    TaskMilestone,
    TaskStatus,
    TaskTag,
)
from harness.client import CONTRACT, FunctionClient
from harness.stack import Organisation, api_address, owner, token_of
from tests.conftest import make_user

MARK = "Wexford"  # in every text of the first organisation
MODULES = ("tasks", "huddles", "leave", "workload", "dashboard")
ENDPOINTS = [key for key in CONTRACT if re.match(rf"\w+ /api/({'|'.join(MODULES)})(/|$)", key)]
TABLES = ("tasks", "task_collaborators", "task_tags", "task_checklist_items", "task_milestones", "task_comments", "task_dependencies", "huddles",
          "huddle_items", "huddle_minutes", "action_items", "leave_entries", "audit_logs", "notifications", "users")


def fill(db, name: str) -> dict[str, int]:
    """One of everything, overdue, blocked and flagged, so that every list would have it."""
    head = make_user(db, f"{name.lower()}@example.com", role=Role.admin, name=f"{name} Head")
    mate = make_user(db, f"{name.lower()}-mate@example.com", name=f"{name} Mate")
    late = date(2026, 1, 5)
    task = Task(title=f"{name} task", owner_id=head.id, status=TaskStatus.blocked, support_needed=name, end_date=late, approval_due=late, raise_at_huddle=True)
    second = Task(title=f"{name} second", owner_id=mate.id, end_date=late)
    huddle = Huddle(title=f"{name} huddle", created_by_id=head.id)
    entry = LeaveEntry(user_id=head.id, leave_type=LeaveType.annual, start_date=clock.today(), end_date=clock.today(), note=name)
    db.add_all([task, second, huddle, entry])
    db.flush()
    item, action = HuddleItem(huddle_id=huddle.id, title=name, task_id=task.id), ActionItem(huddle_id=huddle.id, text=name, assignee_id=mate.id)
    link = TaskDependency(task_id=task.id, depends_on_id=second.id)
    db.add_all([item, action, link, TaskCollaborator(task_id=task.id, user_id=mate.id), TaskTag(task_id=task.id, tag=name), TaskChecklistItem(task_id=task.id, text=name),
                TaskMilestone(task_id=task.id, label=name), TaskComment(task_id=task.id, author_id=head.id, body=name), HuddleMinutes(huddle_id=huddle.id, raw_transcript=name),
                AuditLog(actor_id=head.id, action=name, entity_type="task", entity_id=task.id), Notification(user_id=head.id, kind="comment", text=name)])
    db.commit()
    return {"task_id": task.id, "second": second.id, "huddle_id": huddle.id, "item_id": item.id, "action": action.id, "dependency_id": link.id, "entry_id": entry.id,
            "person": mate.id}


@pytest.fixture()
def victim(client, db_session, organisation):
    return organisation, fill(db_session, MARK)


@pytest.fixture()
def attacker(victim):
    organisation = Organisation()
    organisation.seed()
    engine = make_engine(api_address(organisation.id), pool_size=1)
    with sessionmaker(bind=engine, expire_on_commit=False)() as db:
        own = fill(db, "Mallory")
    with FunctionClient(organisation) as made:
        made.headers["Authorization"] = f"Bearer {token_of('mallory@example.com')}"
        yield made, own
    engine.dispose()


def picture(organisation) -> dict[str, list]:
    return {table: owner().execute(f"select to_jsonb(t) from servie.{table} t where org_id = %s order by id", (organisation.id,)).fetchall() for table in TABLES}


def body_for(key: str, ids: dict[str, int]):
    day = {"leave_type": "annual", "start_date": "2026-08-03", "end_date": "2026-08-03"}
    sent = {
        "POST /api/tasks": {"title": "x", "collaborator_ids": [ids["person"]]},
        "PATCH /api/tasks/{task_id}": {"title": "x", "collaborator_ids": [ids["person"]]},
        "PATCH /api/tasks/{task_id}/status": {"status": "done"},
        "POST /api/tasks/{task_id}/comments": {"body": f"@{MARK.lower()} x"},
        "PUT /api/tasks/{task_id}/checklist": [{"text": "x"}],
        "PUT /api/tasks/{task_id}/milestones": [{"label": "x"}],
        "POST /api/tasks/{task_id}/dependencies": {"depends_on_id": ids["second"]},
        "POST /api/huddles": {"title": "x"},
        "POST /api/huddles/{huddle_id}/items": {"task_id": ids["task_id"]},
        "POST /api/huddles/{huddle_id}/items/reorder": {"item_ids": [ids["item_id"]]},
        "POST /api/huddles/{huddle_id}/minutes": {"raw_transcript": "x"},
        "POST /api/huddles/{huddle_id}/action-items": {"text": "x", "assignee_id": ids["person"]},
        "POST /api/leave": day,
        "PUT /api/leave/{entry_id}": day,
    }
    return sent.get(key)


def address(key: str, ids: dict[str, int]) -> tuple[str, str]:
    method, path = key.split(" ")
    if "action-items/{item_id}" in path:
        path = path.replace("{item_id}", str(ids["action"]))
    return method, re.sub(r"\{(\w+)\}", lambda name: str(ids[name[1]]), path) + ("?new_status=live" if path.endswith("}/status") and "huddles" in path else "")


def test_all_of_them_are_here():
    assert len(ENDPOINTS) == 35
    assert [key for key in ENDPOINTS if key.split(" ")[0] in ("PUT", "PATCH") and body_for(key, dict.fromkeys(("person", "second", "task_id", "item_id"), 1)) is None] == []


@pytest.mark.parametrize("key", ENDPOINTS)
def test_the_rows_of_another_organisation(victim, attacker, key):
    organisation, ids = victim
    client, own = attacker
    before = picture(organisation)
    nobody = dict.fromkeys(ids, 2**31 - 1)
    method, path = address(key, ids)
    answer = client.request(method, path, json=body_for(key, ids))
    assert MARK not in answer.text
    if "{" in key:
        missing = client.request(*address(key, nobody), json=body_for(key, nobody))
        assert (answer.status_code, answer.json()) == (missing.status_code, missing.json()) and answer.status_code == 404
        # their numbers inside what is sent to a row of the attacker's own
        inside = client.request(*address(key, {**own, "item_id": ids["item_id"], "action": ids["action"], "dependency_id": ids["dependency_id"]}), json=body_for(key, ids))
        assert MARK not in inside.text
        assert str(ids["person"]) not in re.findall(r'"id":(\d+)', inside.text)
    else:
        assert answer.status_code < 300, answer.text
    assert picture(organisation) == before


@pytest.mark.parametrize("query", ["owner_id={person}", "involving={person}", f"tag={MARK}", f"q={MARK}"])
def test_a_filter_finds_nothing_of_theirs(victim, attacker, query):
    _, ids = victim
    assert attacker[0].get("/api/tasks?" + query.format(**ids)).json()["data"] == []
    assert attacker[0].get(f"/api/leave?user_id={ids['person']}").json()["data"] == []


@pytest.mark.parametrize("key", ENDPOINTS)
def test_naming_the_other_organisation_opens_nothing(victim, attacker, key):
    organisation, ids = victim
    before = picture(organisation)
    method, path = address(key, ids)
    answer = attacker[0].request(method, path, json=body_for(key, ids), headers={"X-Servie-Org": organisation.address})
    assert answer.status_code in (401, 403, 404) and MARK not in answer.text
    assert picture(organisation) == before


def test_the_mark_would_be_seen(victim, client):
    """The first organisation's own head finds it in every list: the tests above look at something."""
    client.headers["Authorization"] = f"Bearer {token_of(f'{MARK.lower()}@example.com')}"
    _, ids = victim
    for key in ENDPOINTS:
        method, path = address(key, ids)
        if method == "GET" and path != "/api/leave/summary":
            answer = client.get(path)
            assert answer.status_code == 200 and MARK in answer.text, path
    assert json.loads(client.get("/api/leave/summary").text)["success"]


def test_people_of_the_other_organisation_are_not_among_those_shared_with(victim, attacker):
    _, ids = victim
    client, own = attacker
    changed = client.patch(f"/api/tasks/{own['task_id']}", json={"collaborator_ids": [ids["person"], own["person"]]}).json()["data"]
    assert [person["id"] for person in changed["collaborators"]] == [own["person"]]
    assert client.post(f"/api/huddles/{own['huddle_id']}/action-items", json={"text": "x", "assignee_id": ids["person"]}).status_code == 409
