"""The ticket pages say what the self-hosted server says of the same tickets."""

from __future__ import annotations

import io
import random
from datetime import date, datetime, timedelta, timezone
from itertools import product

import openpyxl
import pytest

from app.models import AppSetting, Role, TicketBackfill, TicketBatch, TicketExclusion, TicketGapAck, TicketRow, TicketRule
from app.routes.ticket_exclusions import load_exclusions
from app.ticket_store import resolution_hours
from app.ticket_taxonomy import EXCLUDED_TOPICS
from harness.stack import owner, token_of
from tests.conftest import make_user

BASE = "/api/tickets"
TODAY = date.today()
TEXTS = ["Printer on level 3 is down", "printer  on level 3 IS down", "Reset my password", "install Foo Reader please", "install the updates", "how do I get a badge", "Tableau 100% slow_", "",
         "  ", "100% \\ broken", "\U0001f600 caf\u00e9", "\uff21 wide", "Something else", "something else", "SAP is slow", "sensor 5 is down", "=1+1", "<b>&amp;", "vpn\nfrom home", "[name] cannot print"]
TOPICS = ["Printer Issue", "General Issue", "General Enquiry", "Monitoring Alert", "Facilities or Building", "Licences (from category)", "Hardware / x (from category)", "Unclassified (no description)",
          "Software or Application Issue", "My own topic", "\U0001f600", "\uff21", "Other"]


def fill(db, seed: int, count: int = 250) -> None:
    any_ = random.Random(seed)
    user = db.query(TicketBatch).first() or make_user(db, "up@example.com", name="Up")
    batches = [TicketBatch(filename=f"{n}.xlsx", dataset=any_.choice(["incident", "interaction"]), system=any_.choice(["servicenow", "servicenow", "zendesk"]), uploaded_by_id=user.id, row_count=n,
                           created_at=datetime(2026, 5, 1, tzinfo=timezone.utc) + timedelta(hours=n // 2)) for n in range(6)]
    db.add_all(batches)
    db.flush()

    def when(chance=0.9):
        return datetime.combine(TODAY, datetime.min.time()) - timedelta(days=any_.choice([1, 3, 20, 40, 41, 42, 90, 200, 400]), minutes=any_.randint(0, 3000)) if any_.random() < chance else None

    rows = []
    for _ in range(count):
        opened = when()
        done = opened + timedelta(seconds=any_.choice([-60, 0, 900, 1260, 2700, any_.randint(0, 10**6)])) if opened and any_.random() < 0.7 else None
        rows.append(TicketRow(
            batch_id=any_.choice(batches).id, number=any_.choice(["", *(f"T{n}" for n in range(60))]), opened=opened, resolved_at=done if any_.random() < 0.7 else None,
            closed_at=done, priority=any_.choice(["", "3 - Moderate"]), caller=any_.choice(["", "Ann Tan"]), department=any_.choice(["", "HR", "Finance"]), incident_type=any_.choice(["", "Inquiry/Help"]),
            category=any_.choice(["", "Monitoring", "Software", "Facilities"]), subcategory=any_.choice(["", "x"]), description=any_.choice(TEXTS), state=any_.choice(["", "Open", "Closed", "resolved x"]),
            assignment_group="Desk", team=any_.choice(["", "Desk", "Net"]), assigned_to="", location="L1", kind=any_.choice(["Issue", "Enquiry"]), topic=any_.choice(TOPICS),
            application=any_.choice(["", "SAP", "Unspecified"]), label_source=any_.choice(["rule", "rule", "ai", "manual"])))
    db.add_all(rows)
    first = next(day for day in (TODAY - timedelta(days=300),))
    db.add_all([
        TicketExclusion(topic="My own topic"), TicketExclusion(topic="Never seen"), TicketExclusion(topic="Licences (from category)"),
        TicketGapAck(dataset="incident", date_from=first, date_to=TODAY, reason="Before we began", created_by_id=user.id),
        TicketBackfill(dataset="incident", month=(TODAY - timedelta(days=90)).strftime("%Y-%m"), rows=1),
        TicketRule(kind="topic", pattern="something\\s+.*", label="Something", priority=5), TicketRule(kind="app", pattern="facilities|badge", label="Facilities desk", priority=1),
        TicketRule(kind="topic", pattern="printer", label="Off", priority=1, enabled=False), TicketRule(kind="topic", pattern="(broken", label="Bad", priority=1),
        AppSetting(key="timezone", value='"Pacific/Auckland"'),
    ])
    db.commit()


@pytest.fixture(params=[1, 2])
def head(request, client, db_session):
    fill(db_session, request.param)
    from app import org_profile

    org_profile._stale = True
    load_exclusions(db_session)  # as the self-hosted server does at its start
    yield make_user(db_session, "ann@example.com", role=Role.admin, name="Ann")
    EXCLUDED_TOPICS.clear()


def test_the_list(head, same_answer):
    days = {"date_from": str(TODAY - timedelta(days=100)), "date_to": str(TODAY - timedelta(days=2))}
    asked = [{}, days, {"scope": "incident"}, {"scope": "interaction", "noise": "hide"}, {"noise": "hide"}, {"noise": "hide", "topic": "Monitoring Alert"}, {"noise": "hide", "topic": "My own topic"},
             {"family": "Facilities & Alerts", "noise": "hide"}, {"family": "Unclassified"}, {"family": "Other topics"}, {"family": "Software & Security"}, {"family": "nothing"}, {"team": "Net", "kind": "Issue"},
             {"department": "HR", "state": "Open", "priority": "3 - Moderate"}, {"application": "SAP"}, {"q": "PRINTER"}, {"q": " 100% "}, {"q": "slow_"}, {"q": "\\"}, {"q": "t1"}, {"q": "UIN-"},
             {"page": 2, "limit": 20}, {"page": 99}, {"page": -1, "limit": 0}, {"limit": 1000}, {"scope": "x"}, {"noise": "x"}, {"sort": "x"}, {"date_from": "x"}, {"date_to": "2026-02-30"}, {"sort": "x", "scope": "x"},
             {"date_from": "x", "noise": "x"}, {"scope": "x", "date_from": "x"}]
    for query in asked:
        same_answer(head, f"{BASE}/rows", params=query)
    for sort, scope in product(("-opened", "opened", "number", "topic", "-resolution"), ("", "incident")):
        same_answer(head, f"{BASE}/rows", params={"sort": sort, "scope": scope, "limit": 200})
        same_answer(head, f"{BASE}/rows", params={"sort": sort, "page": 3, "limit": 7})


def test_the_filters_and_the_exclusions(head, same_answer):
    for query in ({}, {"scope": "incident"}, {"noise": "hide"}, {"date_from": str(TODAY - timedelta(days=50))}, {"scope": "x"}, {"noise": "x"}, {"date_to": "x"}):
        same_answer(head, f"{BASE}/facets", params=query)
        same_answer(head, f"{BASE}/exclusions/topics", params=query)
        same_answer(head, f"{BASE}/quality", params=query)
        same_answer(head, f"{BASE}/quality", params={**query, "date_from": "x"})
        same_answer(head, f"{BASE}/ai-classify/candidates", params=query)
    same_answer(head, f"{BASE}/exclusions")


def test_the_sources_day_by_day(head, same_answer, freeze):
    same_answer(head, f"{BASE}/sources")
    same_answer(head, f"{BASE}/backfill")
    for days in (0, 1, 2, 3, 40):
        freeze(datetime.combine(TODAY, datetime.min.time(), tzinfo=timezone.utc) + timedelta(days=days, hours=13))
        same_answer(head, f"{BASE}/sources")
        same_answer(head, f"{BASE}/backfill")


def test_the_reasons_for_a_label(head, same_answer, db_session):
    for (row,) in db_session.query(TicketRow.id).order_by(TicketRow.id).limit(80):
        same_answer(head, f"{BASE}/rows/{row}/explain")
    for text, category, kind in product(TEXTS, ("", "Monitoring", " Building issue "), ("", "Inquiry/Help")):
        same_answer(head, f"{BASE}/rules/test", "POST", json={"text": text, "category": category, "incident_type": kind})


def test_the_rules(head, same_answer, db_session):
    same_answer(head, f"{BASE}/rules")
    [mine] = [r.id for r in db_session.query(TicketRule).filter_by(label="Something")]
    for days in (1, 30, 365, 3650):
        same_answer(head, f"{BASE}/rules/hits?days={days}")
        for kind, pattern, rule_id, enabled in (("topic", "printer|sap", None, True), ("app", "print", None, True), ("topic", "else$", mine, True), ("topic", "x", mine, False), ("topic", "", None, True),
                                                ("topic", ".", None, True), ("topic", "a", 999999, True), ("topic", "(", None, True)):
            body = {"kind": kind, "pattern": pattern, "label": "New", "priority": 2, "enabled": enabled, "rule_id": rule_id}
            ours = same_answer(head, f"{BASE}/rules/preview?days={days}", "POST", json=body) if pattern != "(" else None
            assert ours is None or ours.status_code in (200, 404, 422)


def test_changing_the_rules_gives_the_same_answers(head, same_answer, db_session):
    [shipped] = [r.id for r in db_session.query(TicketRule).filter_by(label="Tableau")]
    known = db_session.get(TicketRule, shipped)
    body = {"kind": known.kind, "pattern": known.pattern, "label": "Tableau", "priority": 16, "enabled": False}
    same_answer(head, f"{BASE}/rules/{shipped}", "PUT", json=body)
    for path, method, sent in ((f"{BASE}/rules/{shipped}", "PUT", {**body, "pattern": "x"}), (f"{BASE}/rules/{shipped}", "DELETE", None), (f"{BASE}/rules/999999", "DELETE", None),
                               (f"{BASE}/rules/999999", "PUT", body), (f"{BASE}/rules", "POST", body), (f"{BASE}/batches/999999", "DELETE", None), (f"{BASE}/coverage/acks/999999", "DELETE", None),
                               (f"{BASE}/rows/999999/explain", "GET", None), (f"{BASE}/exclusions", "PUT", {"topics": ["b", " a ", "b", "\U0001f600", "\uff21"]}), (f"{BASE}/exclusions", "GET", None)):
        same_answer(head, path, method, **({"json": sent} if sent else {}))


def test_labelling_again(head, client, db_session, same_answer):
    from app.ticket_store import classify_rows

    rows = db_session.query(TicketRow).all()
    wanted = classify_rows(db_session, rows)
    labels = {r.id: (r.team, r.kind, r.topic, r.application) for r in rows}
    db_session.rollback()
    answer = client.post(f"{BASE}/reclassify", headers={"Authorization": f"Bearer {token_of(head.email)}"}).json()
    assert answer == {"success": True, "data": wanted.__dict__, "error": None}
    db_session.expire_all()
    assert {r.id: (r.team, r.kind, r.topic, r.application) for r in db_session.query(TicketRow)} == labels
    again = same_answer(head, f"{BASE}/reclassify", "POST").json()["data"]
    assert (again["changed"], again["moves"]) == (0, [])


def _cells(blob: bytes) -> list[tuple]:
    book = openpyxl.load_workbook(io.BytesIO(blob))
    assert book.sheetnames == ["Classified"]
    return [tuple((cell.value, cell.data_type) if cell.value is not None else None for cell in row) for row in book.active.iter_rows()]


def test_the_download(head, client, function_database):
    from app.security import create_access_token
    from harness.plugin import self_hosted

    with self_hosted(function_database) as theirs:
        for query in ({}, {"scope": "incident", "sort": "-resolution"}, {"q": "b", "sort": "number"}, {"noise": "hide", "date_from": "2020-01-01", "date_to": str(TODAY)}, {"q": "nothing at all"}):
            mine = client.get(f"{BASE}/download", params=query, headers={"Authorization": f"Bearer {token_of(head.email)}"})
            other = theirs.get(f"{BASE}/download", params=query, headers={"Authorization": f"Bearer {create_access_token(head.id, 'admin')}"})
            assert mine.status_code == other.status_code
            if mine.status_code == 200:
                assert _cells(mine.content) == _cells(other.content)
                for header in ("content-type", "content-disposition"):
                    assert mine.headers[header] == other.headers[header]


def test_hours_are_rounded_as_python_rounds_them():
    start = datetime(2026, 1, 1, tzinfo=timezone.utc)
    any_ = random.Random(3)
    seconds = [*range(0, 40_000, 7), *range(0, 400_000, 90), *(any_.randint(0, 10**8) for _ in range(3000)), -1, -3600]
    # sent as text: psycopg's own list adapter can fail when other tests ran before in the same process
    listed = "{" + ",".join(map(str, seconds)) + "}"
    found = owner().execute(
        "select servie.resolution_hours(%s, %s::timestamptz + s * interval '1 second') "
        "from unnest(%s::text::int[]) with ordinality u(s, at) order by at", (start, start, listed)).fetchall()
    assert [hours for (hours,) in found] == [resolution_hours(start, start + timedelta(seconds=s)) for s in seconds]
