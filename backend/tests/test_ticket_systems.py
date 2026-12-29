"""A ticket is known by its system and its number: two systems may both have a ticket 1."""

import json

import pytest
from sqlalchemy import select, text

from app import migrations
from app.models import TicketBatch, TicketRow
from app.routes.chatbot import _build, _names, _search_index
from app.ticket_people import person_id
from tests.ticket_fixtures import upload

MAPPING = {"number": "ID", "description": "Subject", "caller": "Requester", "resolution_notes": "Fix"}


def send(client, headers, system, *rows, **more):
    """`rows`: ID, Subject, Requester, Fix."""
    content = "\n".join(["ID,Subject,Requester,Fix", *rows]).encode()
    resp = client.post("/api/tickets/upload", headers=headers, files={"file": ("a.csv", content)},
                       data={"system": system, "mapping": json.dumps(MAPPING), **more})
    assert resp.status_code == 201, resp.text
    return resp.json()["data"]["receipt"]


@pytest.fixture()
def two(client, admin_headers):
    send(client, admin_headers, "zendesk", "1,Printer jam,Ann Lee,Cleared the paper path", "2,Screen is blank,Ann Lee,Replaced the screen")
    return send(client, admin_headers, "freshdesk", "1,Payroll portal rejects me,,Unlocked the payroll portal", "2,Wi-Fi drops,,")


def listed(client, headers, **params):
    found = client.get("/api/tickets/rows", params=params, headers=headers).json()["data"]
    return sorted((r["number"], r["description"], r["caller"]) for r in found)


def test_two_systems_keep_their_own_tickets(client, admin_headers, two):
    ann = person_id("Ann Lee")
    everything = [("1", "Payroll portal rejects me", ""), ("1", "Printer jam", ann), ("2", "Screen is blank", ann), ("2", "Wi-Fi drops", "")]
    assert (two["new"], two["updated"]) == (2, 0)
    assert listed(client, admin_headers) == listed(client, admin_headers, scope="incident") == everything
    again = send(client, admin_headers, "zendesk", "1,Printer jam again,,")  # keeps its own caller
    assert (again["new"], again["updated"]) == (0, 1)
    assert listed(client, admin_headers) == sorted([*everything[:1], ("1", "Printer jam again", ann), *everything[2:]])
    batches = client.get("/api/tickets/sources", headers=admin_headers).json()["data"]["batches"]
    assert sorted(b["live_rows"] for b in batches) == [1, 1, 2]


def test_an_upload_that_names_no_system_is_servicenows(client, admin_headers, db_session):
    assert upload(client, admin_headers).status_code == 201
    assert db_session.scalars(select(TicketBatch.system)).all() == ["servicenow"]


def test_it_help_tells_the_tickets_apart(db_session, two):
    _, index, tickets = _build(db_session)
    assert tickets == 3
    assert {p.ref: p.title for p in index.passages} == {
        "Zendesk 1": "Printer jam", "Zendesk 2": "Screen is blank", "Freshdesk 1": "Payroll portal rejects me"}


def test_a_citation_names_one_ticket():
    assert _names("Zendesk 1", "Restart it [Zendesk 1].") and not _names("Zendesk 1", "Restart it [Zendesk 12].")
    assert _names("KB0000001", "[KB0000001, KB0000002]") and not _names("CASE1", "[CASE12]")


def test_removed_tickets_leave_it_helps_answers(client, admin_headers, db_session, monkeypatch):
    """Also where newer tickets stay, whose rows have the highest number."""
    from app.routes import chatbot

    monkeypatch.setattr(chatbot, "_refresh_soon", lambda db: chatbot._state.update(index=None))
    monkeypatch.setitem(chatbot._state, "index", None)
    assert client.post("/api/setup/sample", headers=admin_headers).status_code == 201
    send(client, admin_headers, "zendesk", "1,Printer jam,,Cleared the paper path")
    assert any(p.ref.startswith("SAMPLE-") for p in _search_index(db_session).passages)
    assert client.delete("/api/setup/sample", headers=admin_headers).status_code == 200
    _search_index(db_session)  # sees the change and has a new one built
    assert {p.ref for p in _search_index(db_session).passages if p.kind == "ticket"} == {"Zendesk 1"}


def test_a_lost_counter_is_looked_for_in_the_same_system(db_session, admin_headers):
    rows = pytest.importorskip("app.tv_analytics_rows")
    from datetime import date, datetime

    for n, (system, place) in enumerate((("zendesk", "Counter Z"), ("freshdesk", "Counter F"), ("zendesk", "")), 1):
        db_session.add(TicketBatch(id=n, filename="a", dataset="interaction", system=system, uploaded_by_id=1))
        db_session.flush()
        db_session.add(TicketRow(batch_id=n, number="1", opened=datetime(2026, 9, n), location=place, topic="T"))
    db_session.commit()
    counted, _ = rows.read_rows(db_session, date(2026, 1, 1))
    assert sorted(r.location for r in counted) == ["Counter F", "Counter Z"]


def test_tickets_from_before_the_systems(engine, client, admin_headers, db_session):
    assert client.post("/api/setup/sample", headers=admin_headers).status_code == 201
    db_session.add(TicketBatch(filename="sample-of-mine.xlsx", uploaded_by_id=1))
    db_session.commit()
    with engine.begin() as conn:
        conn.execute(text("ALTER TABLE ticket_batches DROP COLUMN system"))
        conn.execute(text("DROP TABLE ticket_people"))
        migrations._systems_and_people(conn)
        migrations._systems_and_people(conn)  # accepts what is there already
        found = conn.execute(text("SELECT filename, system FROM ticket_batches")).tuples().all()
        assert conn.execute(text("SELECT count(*) FROM ticket_people")).scalar() == 0
    assert dict(found) == {"sample-interactions": "sample", "sample-incidents": "sample", "sample-of-mine.xlsx": "servicenow"}
