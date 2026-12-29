"""Everything that an organisation holds, given to its administrators in parts, and deleting it."""

from __future__ import annotations

import base64
import json
import re

import pytest

from app.models import AppSetting, AuditLog, Huddle, HuddleMinutes, OrgLogo, Role, Task, TaskTag, User
from harness.stack import FUNCTION_DIR, Organisation, owner, token_of
from tests.conftest import make_user

START, DELETE = "/api/organisations/export", "/api/organisations/delete"
NAME = "Northwind & Co"
_LISTS = (FUNCTION_DIR / "modules/organisations/export_tables.ts").read_text("utf-8")
_EXPORTED, _KEPT = _LISTS.split("export const EXPORTED")[1].split("export const KEPT_BACK")


@pytest.fixture()
def ann(client, db_session):
    db_session.add(AppSetting(key="org_name", value=json.dumps(NAME)))
    db_session.commit()
    return make_user(db_session, "ann@example.com", role=Role.admin, name="Ann")


def signed_in(email: str = "ann@example.com") -> dict[str, str]:
    return {"Authorization": f"Bearer {token_of(email)}"}


def part(client, table: str, after: str | None = None, headers=None):
    return client.get(f"{START}/{table}", params={} if after is None else {"after": after}, headers=headers or signed_in())


def whole(client, table: str) -> tuple[list[dict], int]:
    """All rows of a table, and in how many parts they came."""
    rows, after, parts = [], None, 0
    while parts == 0 or after is not None:
        data = part(client, table, after).json()["data"]
        rows, after, parts = [*rows, *data["rows"]], data["next"], parts + 1
    return rows, parts


def test_every_table_is_exported_or_kept_back_for_a_reason():
    """A new table fails here until modules/organisations/export_tables.ts says which."""
    keys = {table: key for table, key in owner().execute(
        "select c.conrelid::regclass::text, array_agg(a.attname::text order by k.at) from pg_constraint c "
        "cross join unnest(c.conkey) with ordinality k(num, at) join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.num "
        "where c.contype = 'p' and c.connamespace = 'servie'::regnamespace and a.attname <> 'org_id' "
        "and exists (select 1 from pg_attribute o where o.attrelid = c.conrelid and o.attname = 'org_id') group by 1")}
    keys = {table.removeprefix("servie."): key for table, key in keys.items()}
    exported = {name: re.findall(r'"(\w+)"', key or '"id"') for name, key in re.findall(r"^  (\w+): (?:byId|\{ key: \[(.*?)\])", _EXPORTED, re.M)}
    kept = dict(re.findall(r'^  (\w+): "(.+)"', _KEPT, re.M))
    assert set(exported) | set(kept) == set(keys)
    assert not set(exported) & set(kept)
    assert exported == {table: keys[table] for table in exported}


def test_the_parts_together_are_everything(client, db_session, ann):
    client.post("/api/setup/sample", headers=signed_in())
    db_session.add(OrgLogo(id=1, mime="image/png", data=b"\x89PNG\x00\xff"))
    db_session.commit()
    started = client.post(START, headers=signed_in())
    assert started.status_code == 201, started.text
    data = started.json()["data"]
    assert (data["organisation"]["address"], data["organisation"]["officer_email"]) == (client.organisation.address, "test@example.com")
    assert "sub" not in json.dumps(data["organisation"])
    counts = {table["name"]: table["rows"] for table in data["tables"]}
    assert counts["ticket_rows"] > 500 and counts["users"] == 5
    for table, count in counts.items():
        rows, _ = whole(client, table)
        assert len(rows) == count, table
        assert not {"org_id", "password_hash", "token_version"} & {name for row in rows for name in row}, table
    assert whole(client, "ticket_rows")[1] > 1
    assert base64.b64decode(whole(client, "org_logo")[0][0]["data"]) == b"\x89PNG\x00\xff"
    assert [row["full_name"] for row in whole(client, "users")[0]][0] == "Ann"


def test_parts_by_number_and_by_size(client, db_session, ann):
    """1,000 rows at most and about 2 MB, and a key of two columns goes on where it stopped."""
    db_session.add_all(AuditLog(action="x", entity_type="x") for _ in range(2500))
    huddle = Huddle(title="Long", created_by_id=ann.id)
    db_session.add(huddle)
    db_session.flush()
    db_session.add_all(HuddleMinutes(huddle_id=huddle.id, raw_transcript="\u00e9" * 200_000) for _ in range(12))
    db_session.commit()
    client.post(START, headers=signed_in())
    for table, count, parts in (("audit_logs", 2501, 3), ("huddle_minutes", 12, 3), ("profile_grants", 44, 1)):
        rows, came = whole(client, table)
        assert (len(rows), came) == (count, parts), table
        assert len({json.dumps(row, sort_keys=True) for row in rows}) == count
    some = whole(client, "profile_grants")[0]
    place = json.dumps([some[9]["profile_id"], some[9]["module"]])
    assert part(client, "profile_grants", place).json()["data"]["rows"] == some[10:]


@pytest.mark.parametrize("after", ["", "x", "{}", "[]", "[1, 2]", "[null]", "[1.5]", "[[1]]", "[true]", "1"])
def test_a_place_that_is_none(client, ann, after):
    client.post(START, headers=signed_in())
    assert part(client, "tasks", after).status_code == 422


def test_who_may_and_how_often(client, db_session, ann):
    make_user(db_session, "bo@example.com", role=Role.engineer)
    make_user(db_session, "cy@example.com", role=Role.admin)
    for method, path in (("POST", START), ("GET", f"{START}/tasks"), ("POST", DELETE)):
        assert client.request(method, path, headers=signed_in("bo@example.com"), json={"confirm_name": NAME}).status_code == 403
    assert part(client, "tasks").status_code == 409  # so that the history always says who took one
    assert client.post(START, headers=signed_in()).status_code == 201
    assert part(client, "tasks").status_code == 200
    assert part(client, "tasks", headers=signed_in("cy@example.com")).status_code == 409
    for table in ("memberships", "app_meta", "organisations", "constructor", "nothing"):
        assert part(client, table).status_code == 404
    told = client.get("/api/access/history?kind=org", headers=signed_in()).json()["data"]
    assert [(line["action"], line["actor"]["full_name"]) for line in told] == [("org_export", "Ann")]
    assert [client.post(START, headers=signed_in()).status_code for _ in range(3)] == [201, 201, 429]


def test_viewing_as_somebody_exports_nothing_and_reaches_no_account(client, db_session, ann):
    """The other administrator has started an export: seen through their eyes, it is still not one's own."""
    cy = make_user(db_session, "cy@example.com", role=Role.admin)
    client.post(START, headers=signed_in("cy@example.com"))
    token = client.post(f"/api/access/view-as/{cy.id}", headers=signed_in()).json()["data"]["access_token"]
    looking = {"Authorization": f"Bearer {token}"}
    assert client.get("/api/users/me", headers=looking).json()["data"]["email"] == "cy@example.com"
    assert part(client, "tasks", headers=looking).status_code == 403
    for method, path in (("GET", "/api/organisations"), ("GET", "/api/organisations/addresses/abc"), ("POST", "/api/organisations"), ("POST", DELETE), ("POST", START)):
        assert client.request(method, path, headers=looking, json={}).status_code == 403, path


# ---------- deleting ----------


def test_the_name_has_to_be_typed(client, db_session, ann):
    for typed in ("", "northwind & co", "Northwind", client.organisation.address):
        answer = client.post(DELETE, json={"confirm_name": typed}, headers=signed_in())
        assert (answer.status_code, "exactly" in answer.text) == (422, True)
    assert client.post(DELETE, json={}, headers=signed_in()).status_code == 422
    assert db_session.query(User).count() == 1


def test_all_of_it_goes_and_the_address_is_held(client, db_session, ann):
    other = Organisation()
    other.seed()
    client.post("/api/setup/sample", headers=signed_in())
    task = Task(title="x", owner_id=ann.id)
    db_session.add(task)
    db_session.flush()
    db_session.add(TaskTag(task_id=task.id, tag="x"))
    db_session.commit()
    db_session.close()
    org = client.organisation
    assert client.post(DELETE, json={"confirm_name": f" {NAME} "}, headers=signed_in()).status_code == 200
    tables = [name for (name,) in owner().execute(
        "select table_name from information_schema.columns where table_schema = 'servie' and column_name = 'org_id' and table_name <> 'usage_days'")]
    left = {table: owner().execute(f"select count(*) from servie.{table} where org_id = %s", (org.id,)).fetchone()[0] for table in tables}
    assert {table for table, count in left.items() if count} == set()
    assert owner().execute("select count(*) from servie.organisations where id = %s", (org.id,)).fetchone() == (0,)
    assert owner().execute("select org_id from servie.addresses where address = %s", (org.address,)).fetchone() == (None,)
    assert owner().execute("select servie.address_refusal(%s)", (org.address,)).fetchone() == ("taken",)
    assert client.get("/api/users/me", headers=signed_in()).status_code == 403
    assert client.get("/api/profile").status_code == 404
    assert owner().execute("select count(*) from servie.access_profiles where org_id = %s", (other.id,)).fetchone() == (4,)


def test_registering_and_deleting_does_not_give_the_day_s_place_back(client):
    """Else one account could go on until it holds every good address."""
    google = "row('x', 'listed@example.com', 'X', now())::servie.google_account"
    with owner().transaction(force_rollback=True):
        owner().execute("delete from servie.addresses")
        owner().execute("insert into servie.registrants values ('listed@example.com')")
        owner().execute("update servie.platform set organisations_per_day = 2")
        assert owner().execute(f"select servie.registration_refusal({google})").fetchone() == (None,)
        owner().execute("insert into servie.addresses (address) values ('one-that-went'), ('another-gone')")
        assert "no new organisations" in owner().execute(f"select servie.registration_refusal({google})").fetchone()[0]
