"""Labels from the AI service for the tickets that no rule recognised. The service is a stand-in on this computer."""

from __future__ import annotations

import json
from datetime import datetime

import pytest

from ai_help import NOTICE, Groq, said, service
from app.models import TicketBatch, TicketRow, User

URL = "/api/tickets/ai-classify"
GIZMO = "The gizmotron dashboard shows stale data"


@pytest.fixture()
def groq(client, admin_headers, organisation):
    with service():
        made = Groq(organisation)
        assert client.put("/api/ai", json={"on": True, "notice": NOTICE}, headers=admin_headers).status_code == 200
        yield made


def _tickets(db, *texts, **more) -> list[TicketRow]:
    batch = TicketBatch(filename="x", uploaded_by_id=db.query(User.id).first()[0], row_count=0)
    db.add(batch)
    db.flush()
    rows = [TicketRow(**{"batch_id": batch.id, "number": f"INC{batch.id}-{n}", "opened": datetime(2026, 6, 1), "description": text, "kind": "Issue", "topic": "General Issue", **more}) for n, text in enumerate(texts)]
    db.add_all(rows)
    db.commit()
    return rows


def labels(*found) -> dict:
    return said(json.dumps({"labels": [{"id": row, "kind": "Issue", "topic": topic, "application": app} for row, topic, app in found]}))


def _said(db, row):
    db.refresh(row)
    return row.topic, row.application, row.label_source


def test_it_is_off_until_an_administrator_turns_it_on(client, admin_headers, db_session):
    _tickets(db_session, GIZMO)
    refused = client.post(URL, headers=admin_headers)
    assert refused.status_code == 400 and "administrator" in refused.json()["detail"]


def test_the_ai_labels_what_no_rule_recognised_and_nothing_else(client, admin_headers, db_session, groq):
    gizmo, tableau, alert = _tickets(db_session, GIZMO, f"Tableau: {GIZMO}", "x")
    [mine] = _tickets(db_session, GIZMO, topic="General Issue", label_source="manual")
    [known] = _tickets(db_session, "toner", topic="Printer Issue")
    groq.replies(labels((gizmo.id, "Dashboard Data", "Gizmotron"), (tableau.id, "Dashboard Data", ""), (alert.id, "Monitoring Alert", "Nagios"), (mine.id, "Wrong", ""), (known.id, "Wrong", "")))
    answer = client.post(URL, headers=groq.headers(admin_headers))
    assert answer.json()["data"] == {"candidates": 3, "updated": 3, "incomplete": False}
    # without an application of its own the rules say which; an alert has none
    assert [_said(db_session, row) for row in (gizmo, tableau, alert)] == [
        ("Dashboard Data", "Gizmotron", "ai"), ("Dashboard Data", "Tableau", "ai"), ("Monitoring Alert", "", "ai")]
    assert _said(db_session, mine)[0] == "General Issue" and _said(db_session, known)[0] == "Printer Issue"
    client.post("/api/tickets/reclassify", headers=admin_headers)
    assert _said(db_session, gizmo)[2] == "ai"


def test_a_few_tickets_at_a_time_and_the_rest_with_the_next_request(client, admin_headers, db_session, groq):
    rows = _tickets(db_session, *[f"{GIZMO} {n}" for n in range(60)])
    groq.replies(*[labels(*[(row.id, "Dashboard Data", "") for row in rows[at:at + 12]]) for at in range(0, 60, 12)])
    first = client.post(URL, headers=groq.headers(admin_headers))
    assert first.status_code == 200, first.text
    assert first.json()["data"] == {"candidates": 60, "updated": 48, "incomplete": True}
    assert client.post(URL, headers=groq.headers(admin_headers)).json()["data"] == {"candidates": 12, "updated": 12, "incomplete": False}


def test_when_the_service_does_not_answer_the_tickets_keep_their_labels(client, admin_headers, db_session, groq):
    rows = _tickets(db_session, *[GIZMO] * 20)
    groq.replies({"status": 500, "text": "{}"}, {"status": 500, "text": "{}"}, {"status": 500, "text": "{}"})
    refused = client.post(URL, headers=groq.headers(admin_headers))
    assert refused.status_code == 503 and "keep their labels" in refused.json()["detail"]
    assert {_said(db_session, row)[2] for row in rows} == {"rule"}
