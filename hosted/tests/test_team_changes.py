"""The same changes made on both servers, one after the other in one organisation: apart from numbers
and times, the answers, the history and what people are told are the same."""

from __future__ import annotations

import json
import re

import pytest

from app import clock
from app.models import Role
from app.security import create_access_token
from harness.plugin import self_hosted
from harness.stack import token_of
from tests.conftest import make_user

MOMENT = re.compile(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?\+00:00")
TRANSCRIPT = (
    "Ana Tan: I will order the toner\r\n  bo : follow up by May 12\n\nnothing\u2028ACTION - call\x0bwillow\n"
    "O'Neil-Smith: by été 3\nx: too short\nmañana will\ncannot at will.\n: x\nAna:\nstand by me\n" + "will " * 150 + "\n" + "to do\n" * 25)


# every table counts for itself: a task and a comment may have the same number
POINTS_AT = {"task_id": "task", "converted_task_id": "task", "from": "task", "on": "task", "huddle_id": "huddle",
             "created_by_id": "person", "action_item": "action"}
KINDS = {"email": "person", "priority": "task", "items": "huddle", "converted_task_id": "action"}


def _kind(row: dict) -> str:
    return next((kind for key, kind in KINDS.items() if key in row), " ".join(sorted(row)))


class Server:
    """One of the two, with the numbers of its rows written in the order that they appear."""

    def __init__(self, client, token_for) -> None:
        self.client, self.token_for, self.said, self.numbers = client, token_for, [], {}

    def __call__(self, person, method: str, path: str, **sent):
        answer = self.client.request(method, path, headers={"Authorization": f"Bearer {self.token_for(person)}"}, **sent)
        self.said.append((method, re.sub(r"\d+", "N", path), answer.status_code, self.plain(answer.json())))
        return answer.json().get("data")

    def number(self, kind: str, value: int) -> str:
        held = self.numbers.setdefault(kind, {})
        return held.setdefault(value, f"{kind} {len(held)}")

    def plain(self, value, key: str = "", kind: str = ""):
        if isinstance(value, dict):
            return {k: self.plain(v, k, _kind(value)) for k, v in value.items()}
        if isinstance(value, list):
            return [self.plain(v, key, kind) for v in value]
        if isinstance(value, int) and not isinstance(value, bool) and (key == "id" or key in POINTS_AT):
            return self.number(POINTS_AT.get(key, kind), value)
        if isinstance(value, float) and value.is_integer():
            return int(value)  # 5.0 and 5 are one number in JSON
        if key == "detail" and isinstance(value, str) and value.startswith("{"):
            assert json.dumps(json.loads(value)) == value  # as Python writes it
            return self.plain(json.loads(value))
        return MOMENT.sub("T", value) if isinstance(value, str) else value


def _lines(said) -> list[str]:
    """One value on a line, so that a failure shows which."""
    return json.dumps(said, indent=1, sort_keys=True, ensure_ascii=False).splitlines()


@pytest.fixture()
def both(client, db_session, function_database):
    people = [make_user(db_session, f"{name}@example.com", role=role, name=f"{name.title()} Tan")
              for name, role in (("ann", Role.admin), ("bo", Role.engineer), ("cy", Role.engineer))]
    with self_hosted(function_database) as other:
        mine = Server(client, lambda p: token_of(p.email))
        theirs = Server(other, lambda p: create_access_token(p.id, p.role.value, version=p.token_version))

        def run(scenario):
            for server in (mine, theirs):
                for person in people:  # the same numbers for the same people
                    server.number("person", person.id)
                scenario(server, *people)
            for ours, expected in zip(mine.said, theirs.said, strict=True):
                assert _lines(ours) == _lines(expected)

        yield run


def new_only(ask, person):
    """What a person has not read: the other server's are read by then."""
    ask(person, "GET", "/api/notifications?unread_only=true")
    ask.client.post("/api/notifications/read-all", headers={"Authorization": f"Bearer {ask.token_for(person)}"})


def test_the_life_of_a_task(both):
    today = clock.today().isoformat()

    def scenario(ask, ann, bo, cy):
        task = ask(bo, "POST", "/api/tasks", json={
            "title": " \x1fRénové 🚐 ", "description": "d", "start_date": "2026-01-31", "end_date": "2028-01-31", "approval_due": "2026-11-30", "approval_needed": "Budget",
            "recurring": "monthly", "status": "in_progress", "collaborator_ids": [cy.id, cy.id, bo.id, 0], "tags": [" B", "b", "", "a", "Ä"],
            "checklist": [{"text": "one", "done": True}, {"text": "two"}], "milestones": [{"label": "m", "due_date": "2026-08-31", "done": True}, {"label": "n"}]})
        at = f"/api/tasks/{task['id']}"
        new_only(ask, cy)
        ask(bo, "PATCH", at, json={"title": task["title"]})
        ask(bo, "PATCH", at, json={"tags": ["b", "c"], "collaborator_ids": [ann.id], "title": "Van é", "blocked_on": "parts", "start_date": None})
        ask(bo, "PATCH", at, json={"tags": None, "collaborator_ids": None, "priority": "high", "category": "projects"})
        ask(bo, "PATCH", at, json={"category": ""})
        ask(ann, "PATCH", f"{at}/status", json={"status": "blocked"})
        ask(ann, "PATCH", f"{at}/status", json={"status": "blocked"})
        ask(ann, "POST", f"{at}/comments", json={"body": "@bo and (@cy.tan, @Cy) look\n@nobody x@ann"})
        ask(bo, "PUT", f"{at}/checklist", json=[{"text": "b"}, {"text": "a", "done": True}])
        ask(bo, "PUT", f"{at}/milestones", json=[{"label": "z", "due_date": "2026-01-31"}, {"label": "y"}])
        ask(ann, "PATCH", at, json={"status": "done", "end_date": "2028-01-31"})
        new_only(ask, bo), new_only(ask, cy), new_only(ask, ann)
        ask(bo, "GET", f"{at}/activity")
        # the next one, and no other when it is opened and done again
        [follower] = [t for t in ask.client.get("/api/tasks?q=van é", headers={"Authorization": f"Bearer {ask.token_for(bo)}"}).json()["data"] if t["id"] > task["id"]]
        assert (follower["start_date"], follower["end_date"], follower["approval_due"], follower["blocked_on"]) == (today, "2028-02-29", "2026-12-30", "")
        ask(bo, "GET", f"/api/tasks/{follower['id']}")
        ask(bo, "GET", f"/api/tasks/{follower['id']}/activity")
        for status in ("backlog", "done"):
            ask(bo, "PATCH", f"{at}/status", json={"status": status})
        for body in ({"recurring": "weekly"}, {"status": "done"}, {"recurring": "quarterly", "status": "backlog"}):
            ask(bo, "PATCH", f"/api/tasks/{follower['id']}", json=body)
        ask(bo, "POST", f"{at}/dependencies", json={"depends_on_id": follower["id"]})
        [link] = ask(bo, "GET", f"{at}/dependencies")["blocked_by"]
        ask(ann, "GET", f"/api/tasks/{follower['id']}/dependencies")
        ask(bo, "DELETE", f"{at}/dependencies/{link['id']}")
        ask(bo, "GET", f"{at}/activity")
        ask(cy, "DELETE", at)
        ask(bo, "DELETE", at)
        ask(bo, "GET", at)
        for row in ask.client.get("/api/tasks", headers={"Authorization": f"Bearer {ask.token_for(ann)}"}).json()["data"]:
            ask(ann, "DELETE", f"/api/tasks/{row['id']}")
        ask(ann, "GET", "/api/tasks")

    both(scenario)


def test_the_life_of_a_huddle(both):
    today = clock.today().isoformat()

    def scenario(ask, ann, bo, cy):
        tasks = [ask(bo, "POST", "/api/tasks", json={"title": f"T{n}", **body}) for n, body in enumerate((
            {"raise_at_huddle": True, "status": "blocked", "end_date": "2026-01-05", "approval_due": "2026-01-06"}, {"end_date": today},
            {"approval_due": today}, {"status": "blocked"}, {"status": "done", "raise_at_huddle": True}, {"end_date": "2026-01-04"}))]
        huddle = ask(ann, "POST", "/api/huddles", json={"title": "Weekly é", "scheduled_for": today})
        at = f"/api/huddles/{huddle['id']}"
        ask(ann, "POST", f"{at}/items", json={"task_id": tasks[3]["id"], "source": "shortlist"})
        ask(ann, "POST", f"{at}/items", json={"title": "Lights", "notes": "n", "task_id": tasks[1]["id"]})
        ask(ann, "POST", f"{at}/agenda/auto")
        items = [i["id"] for i in ask(ann, "POST", f"{at}/agenda/auto")["items"]]
        ask(ann, "POST", f"{at}/items/reorder", json={"item_ids": [items[0], *reversed(items)]})
        ask(ann, "DELETE", f"{at}/items/{items[1]}")
        ask(ann, "POST", f"{at}/items", json={"title": "Last"})
        ask(ann, "POST", f"{at}/status?new_status=ended")
        ask(ann, "POST", f"{at}/minutes", json={"raw_transcript": TRANSCRIPT})
        ask(ann, "GET", f"{at}/minutes")
        action = ask(ann, "POST", f"{at}/action-items", json={"text": "x" * 500, "assignee_id": cy.id})
        first = ask(ann, "GET", f"{at}/action-items")[0]
        for item in (action, first, first):
            made = ask(ann, "POST", f"/api/huddles/action-items/{item['id']}/to-task")
            if made:
                ask(ann, "GET", f"/api/tasks/{made['task_id']}")
                ask(ann, "GET", f"/api/tasks/{made['task_id']}/activity")
        for row in ask.client.get("/api/tasks", headers={"Authorization": f"Bearer {ask.token_for(ann)}"}).json()["data"]:
            ask.client.delete(f"/api/tasks/{row['id']}", headers={"Authorization": f"Bearer {ask.token_for(ann)}"})
        ask(ann, "GET", at)
        ask(ann, "GET", f"{at}/action-items")

    both(scenario)


def test_leave_reported_changed_and_deleted(both):
    def scenario(ask, ann, bo, _cy):
        def body(start, end, part="full", kind="annual", **more):
            return {"leave_type": kind, "start_date": start, "end_date": end, "day_part": part, **more}

        morning = ask(bo, "POST", "/api/leave", json=body("2026-08-03", "2026-08-03", "am", note="é"))
        afternoon = ask(bo, "POST", "/api/leave", json=body("2026-08-03", "2026-08-03", "pm", "medical"))
        ask(bo, "POST", "/api/leave", json=body("2026-08-03", "2026-08-03", "pm"))
        ask(bo, "POST", "/api/leave", json=body("2026-08-01", "2026-10-01"))
        ask(bo, "POST", "/api/leave", json=body("2026-10-01", "2026-12-02"))
        ask(bo, "PUT", f"/api/leave/{afternoon['id']}", json=body("2026-08-03", "2026-08-03", "am"))
        ask(bo, "PUT", f"/api/leave/{afternoon['id']}", json=body("2026-08-04", "2026-08-10", kind="planned", note="later"))
        ask(ann, "PUT", f"/api/leave/{morning['id']}", json=body("2026-08-03", "2026-08-03"))
        ask(ann, "DELETE", f"/api/leave/{morning['id']}")
        ask(bo, "GET", "/api/leave/summary?year=2026")
        for entry in ask.client.get("/api/leave", headers={"Authorization": f"Bearer {ask.token_for(bo)}"}).json()["data"]:
            ask(bo, "DELETE", f"/api/leave/{entry['id']}")

    both(scenario)


def test_a_long_run_of_spaces_takes_no_time(client, admin_headers):
    """A pattern for the spaces around a text would take minutes, and the worker has two seconds."""
    huddle = client.post("/api/huddles", json={"title": "H"}, headers=admin_headers).json()["data"]["id"]
    made = client.post(f"/api/huddles/{huddle}/minutes", json={"raw_transcript": "Ana:" + " " * 199_000 + "will call"}, headers=admin_headers)
    assert made.status_code == 201, made.text
    assert made.json()["data"]["cleaned_minutes"].endswith("- **Ana**: will call\n")
