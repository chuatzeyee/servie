"""The request form that needs no sign-in: found by the organisation's address, bounded, and handled once."""

from __future__ import annotations

import json
import threading

import httpx
import pytest

from app.models import AppSetting, AuditLog, IntakeRequest, Notification, Role, Task, TaskCategory, User, UserOverride
from chat_help import signed_in
from harness.client import FunctionClient
from harness.stack import FUNCTION, owner
from sqlalchemy import delete, insert
from test_chatbot import another
from tests.conftest import make_user

ASKED = {"requester_name": " Ann ", "requester_email": "Ann@Example.com", "location": " Room 2 ", "summary": " New laptop ", "detail": " as it is "}


def test_a_request_goes_to_the_organisation_of_the_address(client, db_session, admin_headers):
    with another() as (their_db, their_client):
        make_user(their_db, "boss@example.com", role=Role.admin)
        assert client.post("/api/intake", json=ASKED).status_code == 201
        assert their_db.query(IntakeRequest).count() == 0 and their_db.query(Notification).count() == 0
        [row] = db_session.query(IntakeRequest)
        assert (row.requester_name, row.requester_email, row.location, row.summary, row.detail) == ("Ann", "ann@example.com", "Room 2", "New laptop", " as it is ")
        number = their_client.post("/api/intake", json=ASKED).json()["data"]["id"]
        for action in ("accept", "decline"):
            assert client.post(f"/api/intake/{number}/{action}", headers=admin_headers).status_code == 404
        assert [r["id"] for r in client.get("/api/intake", headers=admin_headers).json()["data"]] == [row.id]
        stranger = signed_in(make_user(their_db, "outsider@example.com"))
        assert client.get("/api/intake", headers=stranger).status_code == 403
        assert client.post(f"/api/intake/{row.id}/accept", headers=stranger).status_code == 403
        their_db.expire_all()
        assert their_db.get(IntakeRequest, number).status == "new"
    for headers, status in (({}, 400), ({"X-Servie-Org": "nobody-is-here"}, 404)):
        assert httpx.post(f"{FUNCTION}/api/intake", json=ASKED, headers=headers).status_code == status


def test_only_who_manages_requests_is_told(client, db_session, admin_headers, engineer_headers):
    off = make_user(db_session, "off@example.com", role=Role.admin)
    db_session.add(UserOverride(user_id=off.id, module="requests", level="view", scope=None))
    db_session.commit()
    client.post("/api/intake", json={**ASKED, "summary": "x" * 300})
    told = {(e, t) for e, t in db_session.query(User.email, Notification.text).join(User, User.id == Notification.user_id)}
    assert {e for e, _ in told} >= {"head@example.com"} and not {"off@example.com", "eng@example.com"} & {e for e, _ in told}
    assert all(t == "New IT request from Ann: " + "x" * 300 for _, t in told)


def test_a_flood_ends_at_a_hundred_an_hour_and_the_module_can_be_off(client, db_session):
    db_session.execute(insert(IntakeRequest), [{"requester_name": "x", "requester_email": "x@example.com", "summary": "x"}] * 100)
    db_session.commit()
    assert client.post("/api/intake", json=ASKED).status_code == 429
    owner().execute("update servie.intake_requests set created_at = created_at - interval '61 minutes' where org_id = %s", (client.organisation.id,))
    assert client.post("/api/intake", json=ASKED).status_code == 201
    db_session.add(AppSetting(key="modules_off", value=json.dumps(["requests"])))
    db_session.commit()
    assert client.post("/api/intake", json=ASKED).status_code == 403


@pytest.mark.parametrize("off, listed", [(False, True), (False, False), (True, True)])
def test_the_same_rows_as_the_self_hosted_server_makes(client, db_session, same_answer, off, listed):
    ann = make_user(db_session, "ann@example.com", role=Role.admin)
    if off:
        db_session.add(AppSetting(key="modules_off", value=json.dumps(["tasks"])))
    db_session.execute(delete(TaskCategory))
    if listed:
        db_session.add(TaskCategory(key="request", name="Requests"))
    db_session.commit()
    made = []
    from harness.plugin import self_hosted
    from app.security import create_access_token

    with self_hosted(db_session.get_bind()) as theirs:
        there = {"Authorization": f"Bearer {create_access_token(ann.id, ann.role.value, version=ann.token_version)}"}
        for where, headers in ((client, signed_in(ann)), (theirs, there)):
            db_session.add(IntakeRequest(requester_name="Bo", requester_email="bo@example.com", summary="s" * 300, location="Lobby", detail="d"))
            db_session.commit()
            number = max(n for (n,) in db_session.query(IntakeRequest.id))
            task = where.post(f"/api/intake/{number}/accept", headers=headers).json()["data"]["task_id"]
            db_session.expire_all()
            request, row = db_session.get(IntakeRequest, number), task and db_session.get(Task, task)
            log = db_session.query(AuditLog).filter_by(entity_id=number, action="intake_accepted").one()
            made.append((request.status, request.converted_task_id == task, row and (row.title, row.description, row.category, row.owner_id, row.external_stakeholders,
                         row.status, row.priority), log.actor_id, set(json.loads(log.detail))))
    assert made[0] == made[1]
    same_answer(ann, "/api/intake")
    same_answer(ann, "/api/intake?status_filter=accepted")


def test_two_people_at_once_and_it_is_handled_once(client, organisation, db_session, admin_headers):
    for _ in range(4):
        number = client.post("/api/intake", json=ASKED).json()["data"]["id"]
        answers = []

        def handle(action):
            with FunctionClient(organisation) as mine:
                answers.append(mine.post(f"/api/intake/{number}/{action}", headers=admin_headers).status_code)

        threads = [threading.Thread(target=handle, args=(action,)) for action in ("accept", "accept", "decline", "accept")]
        [t.start() for t in threads]
        [t.join() for t in threads]
        assert sorted(answers)[1:] == [409, 409, 409] and sorted(answers)[0] in (200, 201)
        assert db_session.query(Task).filter(Task.external_stakeholders.like("Ann%")).count() <= 1
        db_session.execute(delete(Task))
        db_session.commit()
