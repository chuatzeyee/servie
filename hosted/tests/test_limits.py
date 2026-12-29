"""What an organisation and the whole service may use: counted exactly, refused in the words that the
screens know, and without one organisation's use stopping another."""

from __future__ import annotations

import re
import time
from contextlib import contextmanager

import psycopg
import pytest

from app.models import Role, Task
from harness.stack import Organisation, api_address, owner, token_of
from in_deno import in_deno
from tests.conftest import make_user

MB = 1048576
PAUSED = re.compile(r"^Servie is paused until \d{1,2} [A-Z][a-z]+ \d{4}$")  # session/refusal.ts
NOBODY = "00000000-0000-0000-0000-000000000000"


@pytest.fixture()
def ada(client, db_session):
    make_user(db_session, "ada@example.com", role=Role.admin, name="Ada")
    return {"Authorization": f"Bearer {token_of('ada@example.com')}"}


def used(org: str) -> tuple[int, int, int]:
    return owner().execute("select coalesce(sum(calls), 0)::int, coalesce(sum(answered), 0)::int, coalesce(sum(exported), 0)::int "
                           "from servie.usage_days where org_id = %s", (org,)).fetchone()


def use(org: str, **what: int) -> None:
    owner().execute(f"insert into servie.usage_days (day, org_id, shard, {', '.join(what)}) values (now()::date, %s, 9, {', '.join(map(str, what.values()))})", (org,))


@contextmanager
def undone(org: str | None = None):
    """The ceilings of the service are the whole stack's, and other tests run: what is changed here is undone."""
    with owner().transaction(force_rollback=True):
        if org:
            owner().execute("select set_config('servie.org_id', %s, true)", (org,))
        yield owner()


def soon(what) -> bool:
    """What a worker does after its answer is done a moment later."""
    for _ in range(50):
        if what():
            return True
        time.sleep(0.1)
    return False


# ---------- counting ----------

def test_an_answer_is_counted_with_its_bytes(client, ada):
    org = client.organisation.id
    sizes = [len(client.get(path, headers=ada).read()) for path in ("/api/users/me", "/api/tasks", "/api/settings")]
    calls, answered, exported = used(org)
    # the harness writes another product name of one letter more
    assert calls == 3 and sum(sizes) - 100 <= answered <= sum(sizes) and exported == 0


def test_an_export_is_counted_apart(client, ada):
    client.post("/api/organisations/export", headers=ada)
    client.get("/api/organisations/export/users", headers=ada)
    calls, answered, exported = used(client.organisation.id)
    assert calls == 2 and 0 < exported < answered


def test_refused_requests_are_counted_for_nobody(client, ada):
    before = used(NOBODY)[0]
    for _ in range(400):  # by several workers, each of which passes on fifty at a time
        assert client.get("/api/users/me").status_code == 401
    client.get("/api/users/me", headers=ada)
    assert used(client.organisation.id)[0] == 1
    assert used(NOBODY)[0] - before >= 200


def test_two_calls_at_once_do_not_wait_for_each_other_for_long(client):
    """Each takes one of four rows at the end of its transaction, and the pause of nobody is looked at with a lock."""
    org = client.organisation.id
    with psycopg.connect(api_address(org)) as first, psycopg.connect(api_address(org), autocommit=True) as second:
        first.execute("select servie.count_call()")  # and does not commit
        second.execute("set lock_timeout = '50ms'")
        passed = 0
        for _ in range(40):
            try:
                second.execute("select servie.count_call()")
                passed += 1
            except psycopg.errors.LockNotAvailable:
                pass
    assert passed >= 18  # three in four


# ---------- the ceilings ----------

@pytest.mark.parametrize("ceiling, what", [("calls_per_month", {"calls": 5}), ("answered_mb_per_month", {"answered": 5 * MB})])
def test_the_whole_service_stops_at_its_ceiling(client, ceiling, what):
    with undone(client.organisation.id) as db:
        db.execute(f"update servie.platform set {ceiling} = 5")
        use(client.organisation.id, **what)
        db.execute("select servie.count_call(%s)", (MB,))  # a megabyte always looks
        until, = db.execute("select paused_until from servie.platform").fetchone()
        assert until.day == 1
        with pytest.raises(psycopg.Error) as refusal:
            db.execute("select servie.enter_public(%s)", (client.organisation.address,))
        assert refusal.value.sqlstate == "SV503" and refusal.value.diag.message_hint == "service"
        assert PAUSED.match(refusal.value.diag.message_primary)


@pytest.mark.parametrize("what", [{"calls": 60_000}, {"answered": 180 * MB}])
def test_an_organisation_is_paused_alone(client, ada, what):
    org, other = client.organisation.id, Organisation()
    other.seed()
    assert client.get("/api/profile").status_code == 200
    use(org, **what)
    for _ in range(600):
        owner().execute("begin")
        owner().execute("select set_config('servie.org_id', %s, true), servie.count_call()", (org,))
        owner().execute("commit")
    for answer in (client.get("/api/users/me", headers=ada), client.get("/api/profile"), client.post("/api/tasks", json={"title": "x"}, headers=ada)):
        assert answer.status_code == 503 and PAUSED.match(answer.json()["detail"].replace("SVCLand", "Servie"))
    assert client.get("/api/profile", headers={"X-Servie-Org": other.address}).status_code == 200
    # nobody else learns of it
    make = client.get("/api/users/me", headers={"Authorization": f"Bearer {token_of('stranger@example.com')}"})
    assert (make.status_code, make.json()["detail"]) == (403, "This account is not in that organisation")


def test_exports_do_not_pause_an_organisation(client):
    with undone(client.organisation.id) as db:
        use(client.organisation.id, answered=300 * MB, exported=299 * MB)
        db.execute("select servie.count_call(%s)", (MB,))
        assert db.execute("select paused_until from servie.organisations where id = %s", (client.organisation.id,)).fetchone() == (None,)


def test_the_operator_ends_a_pause(client):
    with undone() as db:
        db.execute("update servie.platform set paused_until = '2099-01-01'")
        db.execute("select servie.resume()")
        assert db.execute("select paused_until from servie.platform").fetchone() == (None,)


def test_an_export_that_the_month_has_no_room_for(client, ada):
    org, start, table = client.organisation.id, "/api/organisations/export", "/api/organisations/export/users"
    owner().execute("update servie.organisations set stored_bytes = %s where id = %s", (40 * MB, org))
    use(org, answered=40 * MB, exported=40 * MB)
    refused = client.post(start, headers=ada)
    assert refused.status_code == 429 and "Try again on 1 " in refused.json()["detail"]
    owner().execute("update servie.organisations set stored_bytes = %s where id = %s", (10 * MB, org))
    assert client.post(start, headers=ada).status_code == 201
    assert client.get(table, headers=ada).status_code == 200
    use_more = "update servie.usage_days set exported = %s where org_id = %s and shard = 9"
    owner().execute(use_more, (60 * MB, org))
    assert client.get(table, headers=ada).status_code == 429


# ---------- what is kept ----------

def test_what_is_kept_is_measured_after_a_change(client, ada, db_session):
    org = client.organisation.id
    kept = lambda: owner().execute("select stored_bytes, measured_at from servie.organisations where id = %s", (org,)).fetchone()  # noqa: E731
    assert kept() == (0, None)
    client.get("/api/tasks", headers=ada)
    assert kept() == (0, None)
    client.post("/api/tasks", json={"title": "x", "description": "words " * 500}, headers=ada)
    assert soon(lambda: kept()[1])
    stored, at = kept()
    assert 1000 < stored < MB and at is not None
    client.post("/api/tasks", json={"title": "y"}, headers=ada)
    time.sleep(0.5)
    assert kept() == (stored, at)  # not again within ten minutes


def test_a_full_organisation_takes_no_more_and_can_delete(client, ada, db_session):
    org = client.organisation.id
    kept = lambda: owner().execute("select stored_bytes from servie.organisations where id = %s", (org,)).fetchone()[0]  # noqa: E731
    task = client.post("/api/tasks", json={"title": "x"}, headers=ada).json()["data"]
    assert soon(kept)
    owner().execute("update servie.organisations set stored_bytes = %s, measured_at = now() - interval '1 minute' where id = %s", (40 * MB, org))
    for path, body in (("/api/tasks", {"title": "y"}), (f"/api/tasks/{task['id']}/comments", {"body": "z"})):
        refused = client.post(path, json=body, headers=ada)
        assert refused.status_code == 409 and "keeps as much as it may" in refused.json()["detail"], refused.text
    assert client.patch(f"/api/tasks/{task['id']}", json={"title": "better"}, headers=ada).status_code == 200
    # that change had it measured again: there is room after all
    assert soon(lambda: kept() < MB)
    assert client.post("/api/tasks", json={"title": "y"}, headers=ada).status_code == 201
    assert db_session.query(Task).count() == 2


def test_all_shares_together_are_no_more_than_there_is():
    each = "org_calls_per_month * organisations <= calls_per_month, (org_answered_mb_per_month + org_exported_mb_per_month) * organisations <= answered_mb_per_month"
    with undone() as db:
        db.execute("update servie.platform set organisations = default")
        assert db.execute(f"select {each}, org_stored_mb * organisations <= database_mb - 90 from servie.platform").fetchone() == (True, True, True)


def test_there_are_so_many_places_for_organisations(client):
    google = "row('nobody-yet', 'listed-h@example.com', 'X', now())::servie.google_account"
    with undone() as db:
        db.execute("insert into servie.registrants values ('listed-h@example.com')")
        db.execute("update servie.platform set organisations_per_day = 1000000")
        assert db.execute(f"select servie.registration_refusal({google})").fetchone() == (None,)
        db.execute("update servie.platform set organisations = 1")
        assert "no new organisations" in db.execute(f"select servie.registration_refusal({google})").fetchone()[0]


def test_an_import_that_is_not_finished_and_the_search_are_kept_bytes(client, ada):
    org = client.organisation.id
    with undone(org) as db:
        before, = db.execute("select servie.measure_organisation()").fetchone()
        db.execute("insert into servie.ticket_imports (id, user_id, plan, rows) select %s, id, '{}', 1 from servie.users where org_id = %s", (org, org))
        db.execute("insert into servie.ticket_import_parts (import_id, part, count, rows, people, unparsed) "
                   "select %s, 0, 1, to_json(string_agg(md5(n::text), '')), '[]', 0 from generate_series(1, 10000) n", (org,))
        parts, = db.execute("select servie.measure_organisation()").fetchone()
        assert parts - before > 320_000
        db.execute("insert into servie.search_passages (kind, ref, part, title, length, words) "
                   "select 'kb', 'x' || n, 0, md5(n::text), 5, to_tsvector('simple', md5(n::text)) from generate_series(1, 1000) n")
        assert db.execute("select servie.measure_organisation()").fetchone()[0] - parts > 60_000
        db.execute("update servie.organisations set stored_bytes = %s where id = %s", (40 * MB, org))
        with pytest.raises(psycopg.Error, match="keeps as much as it may"):
            db.execute("insert into servie.ticket_import_parts (import_id, part, count, rows, people, unparsed) values (%s, 1, 1, '[]', '[]', 0)", (org,))


def test_assets_have_a_most(client):
    with undone(client.organisation.id) as db:
        db.execute("update servie.platform set org_assets = 1")
        room, = db.execute("insert into servie.warehouses (name, building, room) values ('A', 'B', 'C') returning id").fetchone()
        columns = db.execute(
            "select column_name, data_type from information_schema.columns where table_schema = 'servie' and table_name = 'assets' "
            "and is_nullable = 'NO' and column_default is null and column_name <> 'id'").fetchall()
        add = f"insert into servie.assets ({', '.join(name for name, _ in columns)}) values ({', '.join(['%s'] * len(columns))})"
        values = lambda n: [room if kind == "integer" else f"{name}-{n}" for name, kind in columns]  # noqa: E731
        db.execute(add, values(1))
        with pytest.raises(psycopg.Error, match="as many assets") as refusal:
            db.execute(add, values(2))
    assert refusal.value.sqlstate == "SV409"


def test_nothing_is_imported_once_the_database_is_full(client):
    with undone(client.organisation.id) as db:
        db.execute("update servie.platform set database_mb = 1")
        with pytest.raises(psycopg.Error, match="no room") as refusal:
            db.execute("insert into servie.kb_import_parts default values")
    assert refusal.value.sqlstate == "SV503"


# ---------- the operator's watch ----------

def test_the_service_s_use_is_four_figures_and_names_nobody(client):
    answer = client.get("/api/service-use", headers={"X-Servie-Org": "no-such-one"})
    data = answer.json()["data"]
    assert answer.status_code == 200 and set(data) == {"month", "calls", "answered", "database"}
    assert re.fullmatch(r"\d{4}-\d\d", data.pop("month")) and all(isinstance(v, int) and 0 <= v <= 100 for v in data.values())


def test_the_watch_can_read_while_the_service_is_paused(client):
    with undone(client.organisation.id) as db:
        db.execute("update servie.platform set calls_per_month = 1, paused_until = '2099-01-01'")
        use(client.organisation.id, calls=5)
        assert db.execute("select servie.service_use() ->> 'calls'").fetchone() == ("100",)


# ---------- before the database is asked ----------

ENV = {"SUPABASE_URL": "https://example.com", "SERVIE_DB_URL": "postgresql://nobody@127.0.0.1:1/none", "SERVIE_SIGNING_KEY": "x" * 32}
FLOOD = """
import { handle } from "/servie/app.ts";
import { checkFlood } from "/servie/shared/limits.ts";
import { notePause, refuseWhilePaused } from "/servie/shared/usage.ts";
const said = (work: () => void) => { try { work(); return null; } catch (e) { return [(e as any).status, (e as any).detail]; } };
const from = (address: string) => new Request("https://example.com/", { headers: { "cf-connecting-ip": address } });
const tries = (n: number, work: () => void) => Array.from({ length: n }, () => said(work)).filter((x) => x).length;
export default (given: any) => ({
  account: tries(310, () => checkFlood(from("a"), "one", 1000)),
  another: tries(300, () => checkFlood(from("a"), "two", 1000)),
  later: tries(1, () => checkFlood(from("a"), "one", 62000)),
  address: tries(1210, () => checkFlood(from("b"), undefined, 1000)),
  before: said(() => refuseWhilePaused(5000)),
  organisation: (notePause({ code: "SV503", hint: "organisation", message: given.words }, 5000), said(() => refuseWhilePaused(5000))),
  service: (notePause({ code: "SV503", hint: "service", message: given.words }, 5000), said(() => refuseWhilePaused(6000))),
  minute: said(() => refuseWhilePaused(65001)),
});
"""


def test_floods_and_a_paused_service_cost_no_query():
    words = "Servie is paused until 1 February 2099"
    assert in_deno(FLOOD, {"words": words}, ENV) == {
        "account": 10, "another": 0, "later": 0, "address": 10,
        "before": None, "organisation": None, "service": [503, words], "minute": None}


STRANGER = """
import { handle } from "/servie/app.ts";
const ask = async (path: string, headers = {}, body?: string) => {
  const answer = await handle(new Request(`https://example.com/servie${path}`, { method: body ? "POST" : "GET", headers, body }));
  return [answer.status, (await answer.json()).detail ?? "ok"];
};
export default async () => null;
console.log(JSON.stringify([
  await ask("/api/health"), await ask("/api/tasks"), await ask("/api/tasks", { authorization: "Bearer x" }),
  await ask("/api/tasks", { "content-type": "application/json" }, "{ not json"), await ask("/api/nothing"),
]));
Deno.exit(0);
"""


def test_a_stranger_is_refused_where_there_is_no_database_at_all():
    """The database's address in ENV leads nowhere: an answer other than a 500 did without it."""
    assert in_deno(STRANGER, None, ENV) == [
        [200, "ok"], [401, "Not authenticated"], [401, "Invalid or expired token"], [401, "Not authenticated"], [404, "Not Found"]]


def test_the_figures_of_the_readme_are_the_database_s():
    """hosted/README.md, "Limits": a figure changed in one place only fails here."""
    from harness.stack import HOSTED

    readme = (HOSTED / "README.md").read_text("utf-8")
    # the defaults: a local stack takes any number of organisations
    row = {name: int(value) for name, value in owner().execute(
        "select column_name, column_default from information_schema.columns where table_schema = 'servie' and table_name = 'platform' and data_type = 'integer'")}
    named = re.findall(r"^\| [^|]+ \| `([a-z_]+)` \| ([\d,]+)", readme, re.M)
    assert len(named) == 11
    assert {name: int(value.replace(",", "")) for name, value in named} == {name: row[name] for name, _ in named}
