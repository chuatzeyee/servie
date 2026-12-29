"""What looks at every ticket stops in time and goes on, and changes at the same moment do no harm."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor

import pytest

from app.models import Role, TicketBatch, TicketExclusion, TicketRow, TicketRule
from harness.stack import owner, token_of
from tests.conftest import make_user

BASE = "/api/tickets"
COUNT = 9000


@pytest.fixture()
def many(client, db_session):
    """Enough tickets that no single request gets through them."""
    ann = make_user(db_session, "ann@example.com", role=Role.admin, name="Ann")
    batch = TicketBatch(filename="x", uploaded_by_id=ann.id, row_count=COUNT)
    db_session.add(batch)
    db_session.commit()
    text = "Something here is slow since the last update of the page " * 10
    owner().execute(
        "insert into servie.ticket_rows (org_id, batch_id, number, opened, description, topic, kind) "
        "select org_id, id, 'N' || n, now() - n * interval '1 minute', %s || case when n %% 3 = 0 then ' toner' else '' end, 'Old', 'Issue' "
        "from servie.ticket_batches, generate_series(1, %s) n where id = %s", (text, COUNT, batch.id))
    # rules that take their time
    db_session.add_all(TicketRule(kind="topic", pattern=f"(slow|page).*x.*{n}x", label=f"L{n}", priority=1) for n in range(4))
    db_session.commit()
    return {"Authorization": f"Bearer {token_of('ann@example.com')}"}


def _post(client, headers, path, body=None):
    """As the page does: when the worker's processor time was up nothing of the call was kept, and it is sent again."""
    for _ in range(5):
        answer = client.post(f"{BASE}/{path}", headers=headers, json=body)
        if answer.status_code < 500 or "detail" in answer.text:
            break
    return answer


def _all(client, headers):
    answers = []
    while not answers or "meta" in answers[-1]:
        answer = _post(client, headers, "reclassify")
        assert answer.status_code == 200, answer.text
        answers.append(answer.json())
        assert len(answers) < 200
    return answers


def test_labelling_again_goes_on_until_it_is_through(client, many, db_session):
    answers = _all(client, many)
    assert len(answers) > 1
    lefts = [a["meta"]["left"] for a in answers[:-1]]
    assert lefts == sorted(lefts, reverse=True)
    whole = answers[-1]["data"]
    assert (whole["reclassified"], whole["changed"], whole["preserved"]) == (COUNT, COUNT, 0)
    assert whole["moves"] == [{"from": "Old", "to": "General Issue", "count": COUNT - COUNT // 3}, {"from": "Old", "to": "Printer Issue", "count": COUNT // 3}]
    assert db_session.query(TicketRow).filter_by(topic="Old").count() == 0
    logged = owner().execute("select count(*) from servie.audit_logs where org_id = %s and action = 'reclassify_tickets'", (client.organisation.id,)).fetchone()
    assert logged == (1,)


def test_other_rules_in_the_middle_begin_again(client, many, db_session):
    first = _post(client, many, "reclassify").json()
    assert first["meta"]["left"] > 0
    rule = {"kind": "topic", "pattern": "toner", "label": "Toner", "priority": 0}
    assert _post(client, many, "rules", rule).status_code == 201
    assert _all(client, many)[-1]["data"]["reclassified"] == COUNT
    assert db_session.query(TicketRow).filter_by(topic="Toner").count() == COUNT // 3


def test_the_counts_of_the_parts_add_up(client, many, db_session):
    printer = next(r["id"] for r in client.get(f"{BASE}/rules", headers=many).json()["data"] if r["label"] == "Printer Issue")
    after, total, parts = 0, 0, 0
    while after is not None:
        answer = client.get(f"{BASE}/rules/hits?days=3650&after={after}", headers=many).json()
        total, parts, after = total + answer["data"][str(printer)], parts + 1, answer.get("meta", {}).get("next")
    assert parts > 1 and total == COUNT // 3
    assert client.get(f"{BASE}/rules/hits?after=x", headers=many).status_code == 422
    seen = _post(client, many, "rules/preview", {"kind": "topic", "pattern": "toner", "label": "T", "priority": 1}).json()
    seen, left = seen["data"], seen.get("meta", {}).get("left", 0)
    assert seen["scanned"] + left == COUNT  # the page says that it looked at the newest only
    assert 0 < seen["scanned"] <= COUNT and seen["matches"] == seen["changes"] == pytest.approx(seen["scanned"] / 3, abs=1)


def test_two_runs_at_once_and_deleting_what_they_look_at(client, many, db_session):
    [batch] = db_session.query(TicketBatch.id).first()
    with ThreadPoolExecutor(4) as pool:
        codes = {f.result().status_code for f in [
            *(pool.submit(client.post, f"{BASE}/reclassify", headers=many) for _ in range(3)), pool.submit(client.delete, f"{BASE}/batches/{batch}", headers=many)]}
    assert codes <= {200, 409, 546}
    if db_session.query(TicketBatch).count() == 0:
        assert db_session.query(TicketRow).count() == 0


def test_one_rule_and_one_list_of_two_at_the_same_moment(client, db_session):
    make_user(db_session, "ann@example.com", role=Role.admin, name="Ann")
    headers = {"Authorization": f"Bearer {token_of('ann@example.com')}"}
    rule = {"kind": "topic", "pattern": "same", "label": "Same", "priority": 1}
    with ThreadPoolExecutor(8) as pool:
        codes = sorted(f.result().status_code for f in [pool.submit(client.post, f"{BASE}/rules", headers=headers, json=rule) for _ in range(8)])
        lists = [["a", "b"], ["c"]] * 4
        saved = {f.result().status_code for f in [pool.submit(client.put, f"{BASE}/exclusions", headers=headers, json={"topics": topics}) for topics in lists]}
    assert codes == [201] + [409] * 7 and saved == {200}
    assert sorted(t for (t,) in db_session.query(TicketExclusion.topic)) in (["a", "b"], ["c"])


def test_there_can_be_only_so_many_rules(client, db_session):
    make_user(db_session, "ann@example.com", role=Role.admin, name="Ann")
    headers = {"Authorization": f"Bearer {token_of('ann@example.com')}"}
    db_session.add_all(TicketRule(kind="topic", pattern=f"p{n}", label="x") for n in range(500 - db_session.query(TicketRule).count()))
    db_session.commit()
    refused = client.post(f"{BASE}/rules", headers=headers, json={"kind": "topic", "pattern": "one more", "label": "x"})
    assert refused.status_code == 409 and "500" in refused.json()["detail"]


def test_a_ticket_that_an_import_brought_is_found_by_the_search_as_any_other(client, db_session):
    """An import works out what the search needs while it arrives; what a rebuilt search has is the same."""
    from test_ticket_import import SERVICENOW, book

    make_user(db_session, "ann@example.com", role=Role.admin, name="Ann")
    headers = {"Authorization": f"Bearer {token_of('ann@example.com')}"}
    for round_ in (1, 2):
        rows = [[f"INC{n % 700}", None, "Ann Tan", None, None, None, None, f"Printer {n} jams on level {round_}", None, None, None, None, None, f"Cleaned roller {n}" if n % 4 else None] for n in range(1100)]
        blob = book([SERVICENOW, *rows])
        assert client.post(f"{BASE}/upload", headers=headers, files={"file": ("a.xlsx", blob)}).status_code == 201

    # and the database has counted anew, or the first list after a large import would take minutes
    assert owner().execute("select reltuples > 0 from pg_class where oid = 'servie.ticket_rows'::regclass").fetchone() == (True,)

    def passages():
        return owner().execute("select kind, ref, part, row_id, title, length, words::text from servie.search_passages where org_id = %s order by ref", (client.organisation.id,)).fetchall()

    mine = passages()
    with owner().transaction():
        owner().execute("select set_config('servie.org_id', %s, true)", (client.organisation.id,))
        owner().execute("delete from servie.search_passages where org_id = %s", (client.organisation.id,))
        owner().execute("set local search_path = servie")
        owner().execute("select servie.index_tickets(array(select distinct number from servie.ticket_rows where org_id = %s and resolution_notes <> ''))", (client.organisation.id,))
    assert len(mine) == 525 and mine == passages()
