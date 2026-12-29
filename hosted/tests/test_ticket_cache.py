"""Figures that are kept: nobody sees them after a ticket of the organisation has changed, not even when
the change comes while they are computed."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timezone

import psycopg
import pytest

from app.models import Role
from harness.stack import Organisation, api_address, owner, token_of
from races import holding
from tests.conftest import make_user
from ticket_data import fill

INSIGHT = "/api/tickets/insight?date_from=2026-09-01&date_to=2026-09-30&noise=show"
REPORT = "/api/tickets/report?date_from=2026-09-01&date_to=2026-09-30"
NOW = datetime(2026, 10, 7, 4, tzinfo=timezone.utc)


@pytest.fixture()
def tickets(client, db_session, freeze):
    freeze(NOW)
    ann = make_user(db_session, "ann@example.com", role=Role.admin)
    fill(db_session, ann, 1, date(2026, 9, 1), 30, 60, surveys=8)
    return ann


@pytest.fixture()
def ask(client, tickets):
    return lambda path=INSIGHT: client.get(path, headers={"Authorization": f"Bearer {token_of(tickets.email)}"}).json()["data"]


@pytest.fixture()
def rows(organisation, client):
    with psycopg.connect(api_address(organisation.id), autocommit=True) as db:
        yield db


def kept(rows) -> int:
    return rows.execute("select count(*) from ticket_answers a join ticket_versions v using (version)").fetchone()[0]


def test_a_second_request_reads_what_the_first_computed(ask, rows):
    first = ask()
    assert kept(rows) == 1
    # a mark that nothing but the kept answer has
    rows.execute("""update ticket_answers set answer = json_build_object('insight', json_build_object('mark', 1), 'cut', null)""")
    assert ask() == {"mark": 1}
    assert ask(INSIGHT + "&compare=none") != first
    assert kept(rows) == 2


@pytest.mark.parametrize("write", [
    "insert into ticket_rows (batch_id, number, opened) select min(id), 'NEW', '2026-09-02' from ticket_batches",
    "update ticket_rows set topic = 'Changed'",
    "delete from ticket_rows where id = (select min(id) from ticket_rows)",
    "delete from ticket_batches where id = (select min(id) from ticket_batches)",
    "insert into ticket_batches (filename, uploaded_by_id) select 'x', min(id) from users",
    "insert into ticket_exclusions (topic) values ('Printer Issue')",
    "insert into ticket_gap_acks (dataset, date_from, date_to) values ('incident', '2026-09-01', '2026-09-02')",
    "update survey_results set value = 1",
    "insert into ticket_rules (kind, pattern, label) values ('topic', 'x', 'X')",
    "delete from ticket_rules",
    "insert into ticket_backfills (dataset, month) values ('incident', '2026-09')",
])
def test_every_write_to_the_tickets_makes_them_stale(ask, rows, write):
    ask(), ask(REPORT)
    assert kept(rows) == 2
    assert rows.execute(write).rowcount > 0
    assert kept(rows) == 0


def test_what_is_undone_changes_nothing(ask, rows):
    ask()
    with pytest.raises(ZeroDivisionError), rows.transaction():
        rows.execute("delete from ticket_rows")
        raise ZeroDivisionError
    assert kept(rows) == 1


def test_another_organisations_upload_does_not_make_mine_stale(ask, rows, db_session):
    ask()
    other = Organisation()
    other.seed()
    with psycopg.connect(api_address(other.id), autocommit=True) as db:
        [user] = db.execute("insert into users (email, full_name) values ('zoe@example.com', 'Zoe') returning id").fetchone()
        [batch] = db.execute("insert into ticket_batches (filename, uploaded_by_id) values ('x', %s) returning id", (user,)).fetchone()
        db.execute("insert into ticket_rows (batch_id, number) values (%s, 'X')", (batch,))
        assert db.execute("select count(*) from ticket_answers").fetchone() == (0,)
    assert kept(rows) == 1


def test_the_day_the_zone_and_the_year_are_part_of_it(ask, rows, client, tickets, freeze):
    ask()
    headers = {"Authorization": f"Bearer {token_of(tickets.email)}"}
    for change in ({"timezone": "Pacific/Kiritimati"}, {"fy_start_month": 7}):
        client.patch("/api/settings", json=change, headers=headers)
        ask()
    freeze(datetime(2026, 10, 9, tzinfo=timezone.utc))
    ask()
    assert kept(rows) == 4


def test_no_more_than_forty_are_kept(ask, rows):
    for day in range(1, 31):
        for compare in ("prev", "none"):
            ask(f"/api/tickets/insight?date_from=2026-09-{day:02}&date_to=2026-09-30&compare={compare}")
    assert kept(rows) == 40


def test_figures_computed_while_a_ticket_is_saved_are_not_kept_as_current(ask, rows, organisation, client):
    """The upload is saved after the version was read and before the figures are: a table lock holds the
    request there."""
    before = ask()
    rows.execute("delete from ticket_answers")
    with holding("lock table survey_results in access exclusive mode", ()) as race:
        waiting = race.send(ask)  # it has counted the tickets, and wants the surveys
        rows.execute("update ticket_rows set topic = 'Changed', kind = 'Issue'")
    assert waiting.result(20)["topics"] == before["topics"]
    assert kept(rows) == 0
    assert [t["label"] for t in ask()["topics"]] == ["Changed"]


def test_many_at_once_give_one_answer_and_no_refusal(ask, rows, client, tickets):
    """Those that compute the same never wait for one another, so no two can block each other."""
    headers = {"Authorization": f"Bearer {token_of(tickets.email)}"}
    paths = [f"{INSIGHT}&compare={compare}" for compare in ("prev", "none", "yoy")] * 8
    with ThreadPoolExecutor(8) as pool:
        answers = list(pool.map(lambda path: client.get(path, headers=headers), paths))
    assert [a.status_code for a in answers] == [200] * len(paths)
    assert len({a.text for a in answers}) == 3
    assert kept(rows) <= 3


def test_an_organisation_with_figures_can_be_deleted(ask, organisation):
    ask()
    owner().execute("select servie.delete_organisation(%s)", (organisation.id,))
    assert owner().execute("select count(*) from servie.ticket_versions where org_id = %s", (organisation.id,)).fetchone() == (0,)
