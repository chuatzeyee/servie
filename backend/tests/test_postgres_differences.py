"""What PostgreSQL refuses or answers differently from SQLite. Run on both, with TEST_DATABASE_URL for
PostgreSQL: a person gets the same answer, and never a 500."""

import re
import threading
import time

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event, text

from app import security
from app.db import MAX_DB_ID
from app.main import create_app
from app.models import AppMeta, OrgRole, OrgRoleMember, Site, Task, TaskMilestone, Team, TicketRule
from app.org import positions_of
from app.routes import ticket_rules
from app.ticket_store import compiled_rules
from tests.conftest import POSTGRES, make_user


@pytest.fixture()
def quiet(client):
    """`client`, which answers a crash with a 500 as the server does instead of raising it."""
    return TestClient(client.app, raise_server_exceptions=False)


def _numbered_routes():
    for path, calls in create_app().openapi()["paths"].items():
        if re.search(r"\{\w*id\}", path):
            yield from (pytest.param(method, path, id=f"{method} {path}") for method in calls)


@pytest.mark.parametrize("method, path", _numbered_routes())
def test_an_id_no_row_can_have_is_never_a_crash(quiet, admin_headers, method, path):
    url = re.sub(r"\{\w+\}", str(MAX_DB_ID + 1), path)
    resp = quiet.request(method, url, headers=admin_headers, json={})
    assert 200 <= resp.status_code < 500, resp.text


@pytest.mark.parametrize("path, body", [
    ("/api/tasks", {"title": "Call", "owner_id": MAX_DB_ID + 1}),
    ("/api/tasks", {"title": "Call", "collaborator_ids": [MAX_DB_ID + 1]}),
    ("/api/inventory/assets", {"inventory_number": "PC-1", "network": "guest", "warehouse_id": MAX_DB_ID + 1}),
    ("/api/keys", {"label": "Gate", "warehouse_id": MAX_DB_ID + 1}),
    ("/api/keys", {"label": "Gate", "registry_no": MAX_DB_ID + 1}),
    ("/api/stocktake/sessions", {"warehouse_id": MAX_DB_ID + 1, "quarter": "2026Q4"}),
])
def test_a_number_too_large_in_what_is_sent_is_never_a_crash(quiet, admin_headers, path, body):
    assert quiet.post(path, json=body, headers=admin_headers).status_code < 500


def test_a_nul_character_is_never_a_crash(quiet, admin_headers):
    codes = [
        quiet.post("/api/tasks", json={"title": "Call\0Ana"}, headers=admin_headers).status_code,
        quiet.get("/api/tasks", params={"q": "\0"}, headers=admin_headers).status_code,
        quiet.post("/api/auth/login", json={"email": "a\0@example.com", "password": "x"}).status_code,
    ]
    assert all(code < 500 for code in codes), codes
    if POSTGRES:
        assert codes[:2] == [422, 422]
    # the next request finds the connection usable
    assert quiet.get("/api/tasks", headers=admin_headers).status_code == 200


def test_a_nul_character_in_a_password_is_never_a_crash(quiet, admin_headers, db_session):
    """bcrypt refuses one. Signing in answers the same whether or not the account exists."""
    make_user(db_session, "ben@example.com")
    for email in ("ben@example.com", "nobody@example.com"):
        got = quiet.post("/api/auth/login", json={"email": email, "password": "abc\0"})
        assert (got.status_code, got.json()["detail"]) == (401, "Invalid email or password"), email
    new = {"email": "cat@example.com", "password": "abcdefgh\0ijk", "full_name": "Cat"}
    assert quiet.post("/api/auth/register", json=new).status_code == 422
    for current, wanted, code in (("abc\0", "a-new-password", 403), ("correct-horse-battery", "abcdefgh\0ijk", 422)):
        got = quiet.post("/api/users/me/change-password", headers=admin_headers,
                         json={"current_password": current, "new_password": wanted})
        assert got.status_code == code, got.text


def test_a_password_with_a_nul_takes_as_long_to_refuse_as_any_other(monkeypatch):
    """Otherwise the time would tell which emails have accounts."""
    spent = []
    monkeypatch.setattr(security, "dummy_verify", lambda: spent.append(1))
    assert not security.verify_password("abc\0", security.hash_password("abc"))
    assert spent == [1]


def test_no_text_is_too_long_for_its_column(engine, client, admin_headers, db_session):
    """The longest title allowed, whose notification adds words to it."""
    ben = make_user(db_session, "ben@example.com")
    made = client.post("/api/tasks", json={"title": "x" * 300, "owner_id": ben.id}, headers=admin_headers)
    assert made.status_code == 201, made.text
    if POSTGRES:
        with engine.connect() as conn:
            limited = conn.execute(text(
                "SELECT table_name, column_name FROM information_schema.columns "
                "WHERE table_schema = current_schema() AND character_maximum_length IS NOT NULL")).all()
        assert limited == []


def test_search_ignores_capitals(client, admin_headers):
    client.post("/api/tasks", json={"title": "Replace the PRINTER"}, headers=admin_headers)
    found = client.get("/api/tasks", params={"q": "printer"}, headers=admin_headers).json()["data"]
    assert [t["title"] for t in found] == ["Replace the PRINTER"]


def test_lists_keep_their_order_when_a_row_changes(client, admin_headers, db_session):
    """PostgreSQL gives a changed row last, unless the order is asked for."""
    task = client.post("/api/tasks", json={
        "title": "Move", "status": "blocked", "support_needed": "Van", "end_date": "2026-01-05",
        "approval_due": "2026-01-05", "tags": ["b", "a", "c"],
        "checklist": [{"text": t} for t in ("one", "two", "three")],
        "milestones": [{"label": t} for t in ("one", "two", "three")],
    }, headers=admin_headers).json()["data"]
    client.post("/api/tasks", json={
        "title": "Later", "status": "blocked", "support_needed": "Van", "end_date": "2026-01-05",
        "approval_due": "2026-01-05"}, headers=admin_headers)
    db_session.query(TaskMilestone).filter_by(label="one").update({"done": True})
    db_session.query(Task).filter_by(id=task["id"]).update({"description": "Two trips"})
    db_session.execute(text("UPDATE task_checklist_items SET position = 0"))
    db_session.execute(text("UPDATE task_checklist_items SET done = true WHERE text = 'one'"))
    db_session.commit()

    got = client.get(f"/api/tasks/{task['id']}", headers=admin_headers).json()["data"]
    assert [m["label"] for m in got["milestones"]] == ["one", "two", "three"]
    assert [c["text"] for c in got["checklist"]] == ["one", "two", "three"]
    data = client.get("/api/dashboard", headers=admin_headers).json()["data"]
    for part in ("my_tasks", "overdue", "blocked", "needs_support", "upcoming_approvals"):
        assert [t["title"] for t in data[part]] == ["Move", "Later"], part


def test_positions_keep_their_order_when_a_row_changes(db_session):
    ben = make_user(db_session, "ben@example.com")
    teams = [Team(name=name, leader_id=ben.id) for name in ("One", "Two", "Three")]
    db_session.add_all(teams)
    db_session.flush()
    roles = [OrgRole(team_id=teams[0].id, name=name, lead_id=ben.id) for name in ("Vans", "Keys", "Stock")]
    db_session.add_all(roles)
    db_session.flush()
    db_session.add_all([OrgRoleMember(role_id=role.id, user_id=ben.id) for role in reversed(roles)])
    db_session.commit()
    teams[0].name, roles[0].name = "First", "Trucks"
    db_session.commit()
    names = [p.role or p.team for p in positions_of(db_session, ben.id)]
    assert names == ["First", "Two", "Three", *["Trucks", "Keys", "Stock"] * 2]


@pytest.mark.skipif(not POSTGRES, reason="SQLite relabels before it serves, in the start itself")
@pytest.mark.parametrize("rules_changed, runs", [(False, 1), (True, 2)])
def test_two_starts_relabel_the_tickets_once(client, db_session, monkeypatch, rules_changed, runs):
    """The second waits for the first and finds it done, unless it brought new rules itself."""
    db_session.merge(AppMeta(key=ticket_rules.CLASSIFIER_VERSION_KEY, value="old"))
    db_session.commit()
    running, together, ran = [], [], []

    def relabel(db):
        together.extend(running)
        running.append(1)
        time.sleep(0.4)
        running.pop()
        ran.append(1)
        return 0

    monkeypatch.setattr(ticket_rules, "relabel_all_rows", relabel)
    starts = [threading.Thread(target=ticket_rules._reclassify_in_background, args=(changed,))
              for changed in (rules_changed, rules_changed)]
    for t in starts:
        t.start()
    for t in starts:
        t.join(20)
    assert (len(ran), together) == (runs, [])


def test_the_older_of_two_rules_with_one_priority_still_wins(client, db_session):
    db_session.query(TicketRule).delete()
    for label in ("First", "Second"):
        db_session.add(TicketRule(kind="topic", pattern="vpn", label=label, priority=5))
        db_session.commit()
    db_session.query(TicketRule).filter_by(label="First").update({"pattern": "vpn|remote"})
    db_session.commit()
    from app.tickets import classify

    assert classify("vpn is down", "", "", "", compiled_rules(db_session)).topic == "First"


@pytest.mark.skipif(not POSTGRES, reason="SQLite locks the whole file, and has no such error")
def test_waiting_too_long_for_a_row_is_a_plain_refusal(quiet, client, admin_headers, engine, db_session):
    db_session.add(Site(key="north", name="North"))
    db_session.commit()
    event.listen(engine, "begin", short := lambda conn: conn.exec_driver_sql("SET LOCAL lock_timeout = '200ms'"))
    try:
        with engine.begin() as other:
            other.exec_driver_sql("SELECT * FROM sites WHERE key = 'north' FOR UPDATE")
            resp = quiet.patch("/api/reference/sites/north", json={"name": "Far"}, headers=admin_headers)
        assert (resp.status_code, resp.json()["success"]) == (409, False)
        assert quiet.patch("/api/reference/sites/north", json={"name": "Far"}, headers=admin_headers).status_code == 200
    finally:
        event.remove(engine, "begin", short)
