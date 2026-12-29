"""The insight of the function against the self-hosted server's, on made-up tickets of every kind."""

from __future__ import annotations

import itertools
from datetime import date, datetime, timedelta, timezone
from time import monotonic

import pytest
from sqlalchemy import text

from app.models import Role
from tests.conftest import make_user
from ticket_data import fill, know_exclusions

BASE = "/api/tickets"
NOON = datetime(2026, 10, 7, 4, tzinfo=timezone.utc)  # a Wednesday

# days before "today" of the data's last day, and what else is in it
SHAPES = {
    "empty": {"days": 1, "tickets": 0},
    "one": {"days": 1, "tickets": 1, "datasets": ("incident",)},
    "few": {"days": 9, "tickets": 12, "surveys": 6},
    "weeks": {"days": 80, "tickets": 900, "surveys": 60},
    "gaps": {"days": 260, "tickets": 700, "gaps": True, "surveys": 80},
    "systems": {"days": 60, "tickets": 300, "systems": ("servicenow", "jira"), "uploads": 3},
    "repeated": {"days": 90, "tickets": 400, "uploads": 4, "excluded": ("Laptop swap booking", "Printer Issue", "Unclassified (no description)")},
    "years": {"days": 900, "tickets": 2500, "surveys": 200, "gaps": True, "excluded": ("Zoom rooms",)},
    "walkups": {"days": 200, "tickets": 1500, "datasets": ("interaction",), "surveys": 40},
}


def spans(last: date) -> list[tuple[str, str]]:
    """Periods of every kind around the end of the data."""
    monday = last - timedelta(days=last.weekday())
    month = last.replace(day=1)
    before = (month - timedelta(days=1)).replace(day=1)
    days = [
        (monday, monday + timedelta(days=6)), (monday - timedelta(days=7), monday - timedelta(days=1)),  # weeks
        (monday - timedelta(days=28), monday - timedelta(days=22)),
        (last, last), (last - timedelta(days=2), last), (monday - timedelta(days=10), monday - timedelta(days=8)),  # a few days
        (before, month - timedelta(days=1)), (month, last), (month, (month + timedelta(days=31)).replace(day=1) - timedelta(days=1)),  # months
        (last - timedelta(days=40), last - timedelta(days=9)), (last - timedelta(days=100), last),
        (date(2026, 4, 1), date(2026, 9, 30)), (date(2026, 4, 1), last), (date(2025, 4, 1), date(2026, 3, 31)),  # financial years
        (date(2026, 1, 1), last), (date(2025, 1, 1), date(2025, 12, 31)), (date(2023, 11, 1), date(2024, 2, 29)),
        (date(2024, 3, 1), date(2025, 2, 28)), (last + timedelta(days=30), last + timedelta(days=60)), (date(2020, 1, 1), date(2020, 1, 31)),
    ]
    open_ended = [("", ""), (monday.isoformat(), ""), ("", month.isoformat()), ("2031-01-01", ""), ("", "2019-01-01")]
    return [(a.isoformat(), b.isoformat()) for a, b in days] + open_ended


@pytest.fixture()
def ann(client, db_session):
    return make_user(db_session, "ann@example.com", role=Role.admin)


def ask_all(same_answer, user, queries) -> None:
    for query in queries:
        same_answer(user, f"{BASE}/insight?" + "&".join(f"{k}={v}" for k, v in query.items() if v))


@pytest.mark.parametrize("zone, fy, end", [
    ("Asia/Manila", 4, date(2026, 10, 6)), ("America/New_York", 10, date(2026, 10, 2)), ("Pacific/Kiritimati", 1, date(2026, 9, 30)),
])
@pytest.mark.parametrize("shape", SHAPES)
def test_every_period_of_every_shape(ann, db_session, set_profile, freeze, same_answer, shape, zone, fy, end):
    set_profile(timezone=zone, fy_start_month=fy)
    freeze(NOON)
    options = SHAPES[shape]
    fill(db_session, ann, fy, end - timedelta(days=options["days"] - 1), **options)
    know_exclusions(db_session)
    kinds = itertools.cycle(itertools.product(("", "incident", "interaction"), ("prev", "yoy", "none", "prev"), ("hide", "show")))
    ask_all(same_answer, ann, (
        {"date_from": a, "date_to": b, "scope": scope, "compare": compare, "noise": noise}
        for a, b in spans(end) for scope, compare, noise in itertools.islice(kinds, 3)))


@pytest.mark.parametrize("uploaded", [
    datetime(2026, 7, 10, 2), datetime(2026, 7, 10, 17), datetime(2026, 7, 11, 1), datetime(2026, 7, 12, 17), datetime(2026, 7, 13, 2)])
@pytest.mark.parametrize("last", [date(2026, 7, 9), date(2026, 7, 10), date(2026, 7, 12)])
def test_a_week_that_is_not_all_there(ann, db_session, set_profile, freeze, same_answer, uploaded, last):
    """What is compared depends on the day of the upload, on the organisation's clock."""
    set_profile(timezone="Asia/Manila", fy_start_month=4)
    freeze(datetime(2026, 7, 14, 1, tzinfo=timezone.utc))
    fill(db_session, ann, last.day, last - timedelta(days=99), 100, 2500, uploaded=uploaded.replace(tzinfo=timezone.utc))
    fill(db_session, ann, 5, last - timedelta(days=5), 3, 60, datasets=("incident",), uploaded=uploaded.replace(tzinfo=timezone.utc))
    ask_all(same_answer, ann, (
        {"date_from": a, "date_to": b, "scope": scope, "compare": compare}
        for a, b in (("2026-07-06", "2026-07-12"), ("2026-07-06", "2026-07-08"), ("2026-07-01", "2026-07-31"), ("2026-07-13", "2026-07-19"))
        for scope in ("", "incident", "interaction") for compare in ("prev", "yoy")))


@pytest.mark.parametrize("filters", [
    {"topic": "Printer Issue"}, {"topic": "Monitoring Alert"}, {"topic": "Laptop swap booking"}, {"topic": "100%25 _down_"}, {"topic": "nothing"},
    {"family": "Facilities %26 Alerts"}, {"family": "Unclassified"}, {"family": "Other topics"}, {"family": "Accounts %26 Access"}, {"family": "x"},
    {"application": "Unspecified"}, {"team": "IT", "kind": "Issue"}, {"department": "Área"}, {"state": "Closed Complete"}, {"priority": "2 - High"},
])
def test_filters(ann, db_session, freeze, same_answer, filters):
    freeze(NOON)
    fill(db_session, ann, 3, date(2026, 7, 1), 95, 900, uploads=2, excluded=("Laptop swap booking",))
    know_exclusions(db_session)
    ask_all(same_answer, ann, ({"date_from": "2026-08-31", "date_to": to, "noise": noise, **filters}
                               for to in ("2026-09-06", "2026-10-03") for noise in ("hide", "show")))


@pytest.mark.parametrize("seed", range(6))
def test_the_summary_in_words(ann, db_session, set_profile, freeze, same_answer, seed):
    set_profile(timezone="Europe/Paris", fy_start_month=4)
    freeze(NOON)
    end = date(2026, 10, 1) + timedelta(days=seed)
    fill(db_session, ann, seed, end - timedelta(days=199), 200, [5, 60, 700, 1500, 3000, 40][seed], uploads=1 + seed % 2)
    for (a, b), compare, noise in itertools.product(spans(end), ("prev", "yoy"), ("hide", "show")):
        same_answer(ann, f"{BASE}/analyse?date_from={a}&date_to={b}&compare={compare}&noise={noise}", "POST")


@pytest.mark.parametrize("query", [
    "date_from=2026-02-30", "date_to=x", "date_from=2026-10-02&date_to=2026-10-01", "compare=x", "noise=x", "scope=x", "date_from=2026-1-1",
    "noise=x&scope=x", "date_from=%F0%9D%9F%AE026-01-01", "date_from=+2026-01-01",
])
def test_what_is_refused(ann, same_answer, query):
    for method, path in (("GET", "insight"), ("POST", "analyse")):
        assert same_answer(ann, f"{BASE}/{path}?{query}", method).status_code == 400


def test_a_period_has_to_be_of_this_age(client, ann, admin_headers):
    """Not in the self-hosted server: a chart of ten thousand years is more than a function may compute."""
    for query in ("date_from=0001-01-01", "date_to=9999-12-31"):
        answer = client.get(f"{BASE}/insight?{query}", headers=admin_headers)
        assert answer.status_code == 400 and answer.json()["detail"].endswith("must be between 1900 and 2199")
    widest = client.get(f"{BASE}/insight?date_from=1900-01-01&date_to=2199-12-31", headers=admin_headers)
    assert widest.status_code == 200 and len(widest.json()["data"]["series"]) == 3600


def test_a_sheet_with_one_number_in_every_row(client, ann, db_session, admin_headers):
    """Only its last row counts, and finding it must not compare every row with every other."""
    fill(db_session, ann, 1, date(2026, 9, 1), 30, 1, datasets=("incident",))
    db_session.execute(text("insert into ticket_rows (batch_id, number, opened, topic) select (select min(id) from ticket_batches), 'N/A', "
                            "timestamptz '2026-09-01' + n * interval '1 minute', 'T' from generate_series(1, 30000) n"))
    db_session.commit()
    began = monotonic()
    answer = client.get(f"{BASE}/insight?date_from=2026-09-01&date_to=2026-09-30&topic=T", headers=admin_headers)
    assert answer.json()["data"]["totals"]["total"] == 1
    assert monotonic() - began < 5
