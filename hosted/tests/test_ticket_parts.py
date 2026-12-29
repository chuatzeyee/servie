"""An import in parts: nothing shows before the end, every call can be sent again, two at the same moment do no
harm, and nobody but the person who started it can go on with it."""

from __future__ import annotations

import uuid
from concurrent.futures import ThreadPoolExecutor

import pytest

from app.models import Role, TicketBatch, TicketRow, User
from harness.client import FunctionClient
from harness.stack import Organisation, owner, token_of
from tests.conftest import make_user

IMPORT = "/api/tickets/import"
COLUMNS = ("Number", "Description", "Caller")


def _start(rows: int, columns=COLUMNS, filled=COLUMNS, **more) -> dict:
    one = [{"name": c, "filled": c in filled, "day_first": False, "month_first": False, "dates": None} for c in columns]
    return {"id": str(uuid.uuid4()), "filename": "a.xlsx", "sheets": [{"rows": rows, "columns": one}], "skipped": 0, **more}


def _rows(first: int, count: int) -> dict:
    return {"sheet": 0, "rows": [[f"INC{n}", "VPN is down", "Ann Tan"] for n in range(first, first + count)], "names": ["Ann Tan"]}


@pytest.fixture()
def call(client, db_session):
    make_user(db_session, "ann@example.com", role=Role.admin, name="Ann")
    make_user(db_session, "bo@example.com", role=Role.engineer, name="Bo")

    def send(path: str, body=None, who: str = "ann@example.com", on: FunctionClient = client):
        return on.post(f"{IMPORT}/{path}", json=body, headers={"Authorization": f"Bearer {token_of(who)}"})

    return send


def test_nothing_shows_before_the_end_and_every_call_can_be_sent_again(call, db_session):
    start = _start(5)
    first, again = call("start", start), call("start", start)
    assert first.json() == again.json() and first.json()["data"]["sheets"] == [{"sheet": 0, "columns": [0, 1, 2], "people": [2]}]
    path = start["id"]
    assert call(f"{path}/finish").status_code == 409  # nothing has arrived
    assert call(f"{path}/parts/1", _rows(3, 2)).status_code == 200
    assert "Only 2 of 5 rows" in call(f"{path}/finish").json()["detail"]
    for _ in range(2):
        assert call(f"{path}/parts/0", _rows(0, 3)).status_code == 200
    assert db_session.query(TicketBatch).count() == db_session.query(TicketRow).count() == 0
    done = call(f"{path}/finish")
    assert done.status_code == 201 and done.json()["data"]["receipt"]["new"] == 5
    assert call(f"{path}/finish").json() == done.json() and call(f"{path}/finish").status_code == 201
    assert call(f"{path}/parts/0", _rows(0, 3)).status_code == 200  # late
    assert call("start", start).json() == first.json()
    assert [r.number for r in db_session.query(TicketRow).order_by(TicketRow.id)] == [f"INC{n}" for n in range(5)]
    assert db_session.query(TicketBatch).count() == 1


def test_calls_at_the_same_moment(call, db_session):
    start = _start(2000)
    with ThreadPoolExecutor(12) as pool:
        assert {r.status_code for r in pool.map(lambda _: call("start", start), range(4))} == {200}
        parts = [n for n in range(4) for _ in range(2)]
        assert {r.status_code for r in pool.map(lambda n: call(f"{start['id']}/parts/{n}", _rows(n * 500, 500)), parts)} == {200}
        answers = list(pool.map(lambda _: call(f"{start['id']}/finish"), range(6)))
    assert {r.status_code for r in answers} == {201} and len({r.text for r in answers}) == 1
    assert (db_session.query(TicketBatch).count(), db_session.query(TicketRow).count()) == (1, 2000)
    assert owner().execute("select count(*) from servie.ticket_import_parts where import_id = %s", (start["id"],)).fetchone() == (0,)


def test_a_part_that_arrives_with_the_end_is_in_or_the_end_waits_for_it(call, db_session):
    for _ in range(8):
        start = _start(4)
        assert call("start", start).status_code == 200
        call(f"{start['id']}/parts/0", _rows(0, 2))
        with ThreadPoolExecutor(2) as pool:
            part, end = pool.submit(call, f"{start['id']}/parts/1", _rows(2, 2)), pool.submit(call, f"{start['id']}/finish")
            assert part.result().status_code == 200 and end.result().status_code in (201, 409)
        assert call(f"{start['id']}/finish").json()["data"]["row_count"] == 4
    assert db_session.query(TicketRow).count() == 32


def test_only_the_person_who_started_it_goes_on(call, client):
    start = _start(1)
    assert call("start", start).status_code == 200
    other = Organisation()
    other.seed()
    owner().execute("insert into servie.users (org_id, email, full_name, role, status, profile_id) select %s, 'ann@example.com', 'Ann', 'admin', 'active', id "
                    "from servie.access_profiles where org_id = %s and name = 'Head'", (other.id, other.id))
    with FunctionClient(other) as elsewhere:
        for who, on in (("bo@example.com", client), ("ann@example.com", elsewhere)):
            assert call(f"{start['id']}/parts/0", _rows(0, 1), who, on).status_code == 404
            assert call(f"{start['id']}/finish", None, who, on).status_code == 404
        assert call("start", start, "bo@example.com").status_code == 409
        assert call("start", start, "ann@example.com", elsewhere).status_code == 200  # one of its own under the same number
    assert call("start", {**start, "filename": "other.xlsx"}).status_code == 409


def test_what_does_not_agree_with_the_start_is_refused(call):
    start = _start(1, filled=("Number", "Description"))
    path = f"{start['id']}/parts/0"
    assert call("start", start).status_code == 200
    assert call(path, _rows(0, 1)).status_code == 422  # a caller where the start said there is none
    good = {"sheet": 0, "rows": [["INC1", "x", None]], "names": []}
    for wrong in ({"sheet": 1}, {"rows": []}, {"rows": [["INC1"]]}, {"rows": [["INC1", "x", 5]]}, {"rows": [["INC1", "x", {"n": 5}]]}, {"rows": "x"}, {"names": [1]},
                  {"rows": good["rows"] * 501}, {"more": 1}):
        assert call(path, {**good, **wrong}).status_code == 422, wrong
    assert call(f"{start['id']}/parts/-1", good).status_code == 422
    assert call("nonsense/parts/0", good).status_code == 422
    assert call(path, good).status_code == 200 and call(f"{start['id']}/finish").status_code == 201


def test_tickets_that_somebody_else_imported_meanwhile_are_not_overlooked(call, db_session):
    slim = _start(1, filled=("Number", "Description"))
    assert call("start", slim).status_code == 200
    assert call(f"{slim['id']}/parts/0", {"sheet": 0, "rows": [["INC0", "Slim", None]], "names": []}).status_code == 200
    whole = _start(1)
    call("start", whole), call(f"{whole['id']}/parts/0", _rows(0, 1))
    assert call(f"{whole['id']}/finish").status_code == 201
    assert "at the same time" in call(f"{slim['id']}/finish").json()["detail"]
    assert db_session.query(TicketBatch).count() == 1


def test_an_organisation_can_only_keep_so_many(call, db_session):
    [most] = owner().execute("select tickets_per_organisation from servie.platform").fetchone()
    assert call("start", _start(most + 1)).status_code == 409
    batch = TicketBatch(filename="x", uploaded_by_id=db_session.query(User.id).first()[0], row_count=0)
    db_session.add(batch)
    db_session.commit()
    both = [_start(3), _start(3)]
    for one in both:
        assert call("start", one).status_code == 200
        assert call(f"{one['id']}/parts/0", _rows(both.index(one) * 3, 3)).status_code == 200
    owner().execute("insert into servie.ticket_rows (org_id, batch_id) select org_id, id from servie.ticket_batches, generate_series(1, %s) where id = %s", (most - 4, batch.id))
    assert call(f"{both[0]['id']}/finish").status_code == 201
    refused = call(f"{both[1]['id']}/finish")
    assert refused.status_code == 409 and "can keep 1 more tickets, and this file has 3" in refused.json()["detail"]
    assert db_session.query(TicketRow).count() == most - 1


def test_unfinished_imports_do_not_pile_up(call):
    open_ = [_start(1) for _ in range(4)]
    assert [call("start", one).status_code for one in open_] == [200, 200, 200, 503]
    owner().execute("update servie.ticket_imports set touched_at = touched_at - interval '11 minutes' where id = %s", (open_[0]["id"],))
    assert call("start", open_[3]).status_code == 200
    assert call(f"{open_[0]['id']}/parts/0", _rows(0, 1)).status_code == 404
