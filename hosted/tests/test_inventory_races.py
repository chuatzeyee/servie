"""Inventory, keys, stocktake and the lists of Admin when two requests come at the same moment."""

from __future__ import annotations

import pytest

from app.models import (
    Asset,
    AssetMovement,
    KeyIssue,
    MovementKind,
    Network,
    Site,
    StocktakeRecord,
    StocktakeSession,
    StorageLoan,
    Warehouse,
    WarehouseKey,
)
from races import together

ADVISORY = "select pg_advisory_xact_lock(hashtextextended('servie ' || %s || ' ' || %s, 0))"


def row(table: str) -> str:
    return f"select 1 from {table} where id = %s for update"


@pytest.fixture()
def rooms(client, db_session):
    made = Warehouse(name="Store", building="North"), Warehouse(name="Annex", building="South")
    db_session.add_all([*made, Site(key="north", name="North", sort=0), Site(key="south", name="South", sort=1)])
    db_session.commit()
    return [room.id for room in made]


@pytest.fixture()
def add(db_session):
    def adding(thing):
        db_session.add(thing)
        db_session.commit()
        return thing.id

    return adding


@pytest.fixture()
def asset(rooms, add):
    return add(Asset(inventory_number="USB-1001", network="corporate", warehouse_id=rooms[0], is_storage_device=True))


@pytest.fixture()
def call(client, admin_headers):
    def calling(method, path, body=None):
        return lambda: client.request(method, path, json=body, headers=admin_headers)

    return calling


def codes(answers) -> list[int]:
    return sorted(answer.status_code for answer in answers)


def refusal(answers) -> str:
    [found] = [a.json().get("detail") or a.json()["error"] for a in answers if a.status_code >= 400]
    return found


def count(db_session, model, **where) -> int:
    db_session.expire_all()
    return db_session.query(model).filter_by(**where).count()


def test_two_loans_of_one_asset(call, db_session, asset):
    lend = [call("POST", "/api/inventory/loans", {"asset_id": asset, "borrower": name}) for name in ("Ana", "Bo")]
    answers = together(row("assets"), (asset,), *lend)
    assert (codes(answers), refusal(answers)) == ([201, 409], "Storage device already on loan")
    assert count(db_session, StorageLoan) == count(db_session, AssetMovement, kind=MovementKind.loan_out) == 1


def test_a_loan_returned_twice(call, db_session, asset):
    loan = call("POST", "/api/inventory/loans", {"asset_id": asset, "borrower": "Ana"})().json()["data"]["id"]
    answers = together(row("storage_loans"), (loan,), *[call("POST", f"/api/inventory/loans/{loan}/return")] * 2)
    assert (codes(answers), refusal(answers)) == ([200, 400], "Loan already returned")
    assert count(db_session, AssetMovement, kind=MovementKind.loan_return) == 1


@pytest.mark.parametrize("first", ["loan", "delete"])
def test_a_loan_of_an_asset_being_deleted(call, db_session, asset, first):
    requests = [call("POST", "/api/inventory/loans", {"asset_id": asset, "borrower": "Ana"}), call("DELETE", f"/api/inventory/assets/{asset}")]
    answers = together(row("assets"), (asset,), *(requests if first == "loan" else reversed(requests)))
    assert codes(answers) in ([201, 409], [200, 404])
    assert count(db_session, StorageLoan) == count(db_session, Asset)


def test_one_step_taken_twice(call, db_session, asset):
    answers = together(row("assets"), (asset,), *[call("POST", f"/api/inventory/assets/{asset}/stage", {"stage": "imaging"})] * 2)
    assert (codes(answers), refusal(answers)) == ([200, 400], "This asset can't go from imaging to imaging")
    assert count(db_session, AssetMovement, kind=MovementKind.stage) == 1


@pytest.mark.parametrize("copies", [1, 2])
def test_more_issues_of_a_key_than_copies(call, db_session, add, copies):
    key = add(WarehouseKey(label="Gate", copies=copies))
    issues = [call("POST", f"/api/keys/{key}/issue", {"holder": f"Person {n}"}) for n in range(copies + 1)]
    answers = together(row("warehouse_keys"), (key,), *issues)
    assert (codes(answers), refusal(answers)) == ([201] * copies + [409], "Every copy of this key is issued. Return one first")
    assert count(db_session, KeyIssue) == copies


def test_a_key_returned_twice(call, add):
    key = add(WarehouseKey(label="Gate"))
    issue = call("POST", f"/api/keys/{key}/issue", {"holder": "Ana"})().json()["data"]["open_issues"][0]["id"]
    answers = together(row("key_issues"), (issue,), *[call("POST", f"/api/keys/issues/{issue}/return")] * 2)
    assert (codes(answers), refusal(answers)) == ([200, 400], "Key already returned")


def test_a_key_issued_while_it_is_deleted(call, db_session, add):
    key = add(WarehouseKey(label="Gate"))
    answers = together(row("warehouse_keys"), (key,), call("POST", f"/api/keys/{key}/issue", {"holder": "Ana"}), call("DELETE", f"/api/keys/{key}"))
    assert codes(answers) in ([201, 409], [200, 404])
    assert count(db_session, KeyIssue) == count(db_session, WarehouseKey)


def test_two_stocktakes_of_one_room(call, db_session, rooms):
    start = call("POST", "/api/stocktake/sessions", {"warehouse_id": rooms[0], "quarter": "2026-Q4"})
    answers = together(row("warehouses"), (rooms[0],), start, start)
    assert (codes(answers), refusal(answers)) == ([201, 409], "A stocktake is already open for this warehouse. Finish it first")
    assert count(db_session, StocktakeSession) == 1


@pytest.fixture()
def session(call, rooms, asset):
    return call("POST", "/api/stocktake/sessions", {"warehouse_id": rooms[0], "quarter": "2026-Q4"})().json()["data"]["id"]


def test_two_people_count_one_asset(call, db_session, session):
    sight = call("POST", f"/api/stocktake/sessions/{session}/sight", {"heard": "1001"})
    answers = together(row("stocktake_sessions"), (session,), sight, sight)
    assert codes(answers) == [200, 200]
    assert sorted(a.json()["data"]["already_sighted"] for a in answers) == [False, True]
    assert count(db_session, StocktakeRecord) == count(db_session, AssetMovement, kind=MovementKind.sighted) == 1


def test_a_count_while_the_stocktake_closes(call, db_session, session):
    close = call("POST", f"/api/stocktake/sessions/{session}/close")
    answers = together(row("stocktake_sessions"), (session,), close, call("POST", f"/api/stocktake/sessions/{session}/sight", {"heard": "1001"}), close)
    closed, sighted, again = answers
    assert codes([closed, again]) == [200, 400]
    assert sighted.status_code in (200, 400)
    assert count(db_session, StocktakeRecord) == (1 if sighted.status_code == 200 else 0)


@pytest.mark.parametrize("name", ["Harbour", "HARBOUR"])
@pytest.mark.parametrize("things, more", [("sites", {}), ("categories", {}), ("networks", {"colour": "red"})])
def test_one_name_given_twice(call, organisation, things, more, name):
    table = {"categories": "task_categories"}.get(things, things)
    answers = together(ADVISORY, (table, organisation.id), *(
        call("POST", f"/api/reference/{things}", {"name": given, **more}) for given in ("Harbour", name)))
    assert codes(answers) == [201, 409]
    [won] = [a.json()["data"]["name"] for a in answers if a.status_code == 201]
    assert refusal(answers) == f"The name {won} is already used"


def test_one_tag_on_two_assets(call, organisation, db_session, rooms):
    new = [call("POST", "/api/inventory/assets", {"inventory_number": n, "network": "corporate", "warehouse_id": rooms[0], "barcode": "B-1"})
           for n in ("PC-1", "PC-2")]
    answers = together(ADVISORY, ("asset tags", organisation.id), *new)
    assert codes(answers) == [201, 409]
    assert refusal(answers).startswith("barcode 'B-1' is already on PC-")
    assert count(db_session, Asset, barcode="B-1") == 1


@pytest.mark.parametrize("path, body", [
    ("/api/inventory/assets", {"inventory_number": "PC-1", "network": "corporate"}),
    ("/api/keys", {"label": "Gate", "registry_no": 7}),
])
def test_one_number_given_twice(call, rooms, path, body):
    new = call("POST", path, {**body, "warehouse_id": rooms[0]})
    answers = together(row("warehouses"), (rooms[0],), new, new)
    assert codes(answers) == [201, 409]


USES = {
    "asset": ("networks", "vault", "POST", "/api/inventory/assets", lambda room: {"inventory_number": "PC-1", "network": "vault", "warehouse_id": room}),
    "template": ("networks", "vault", "POST", "/api/inventory/templates", lambda _: {"name": "Laptop", "network": "vault", "asset_type": "laptop"}),
    "room": ("sites", "east", "POST", "/api/inventory/warehouses", lambda _: {"name": "Cage", "building": "East"}),
    "key": ("sites", "east", "POST", "/api/keys", lambda _: {"label": "Gate", "site": "East"}),
}


@pytest.mark.parametrize("first", ["use", "delete"])
@pytest.mark.parametrize("use", USES)
def test_a_row_of_a_list_used_while_it_is_deleted(call, organisation, db_session, rooms, use, first):
    table, key, method, path, body = USES[use]
    db_session.add_all([Network(key="vault", name="Vault", colour="red", sort=9), Site(key="east", name="East", sort=9)])
    db_session.commit()
    requests = [call(method, path, body(rooms[0])), call("DELETE", f"/api/reference/{table}/{key}")]
    answers = together(f"select 1 from {table} where org_id = %s and key = %s for update", (organisation.id, key),
                       *(requests if first == "use" else reversed(requests)))
    used, deleted = answers if first == "use" else reversed(answers)
    assert (used.status_code, deleted.status_code) in ((201, 409), (422, 200)), (used.text, deleted.text)
    left = count(db_session, Network if table == "networks" else Site, key=key)
    assert left == (1 if used.status_code == 201 else 0)


@pytest.mark.parametrize("first", ["use", "rename"])
def test_a_site_used_while_it_is_renamed(call, organisation, db_session, rooms, first):
    requests = [call("POST", "/api/inventory/warehouses", {"name": "Cage", "building": "North"}), call("PATCH", "/api/reference/sites/north", {"name": "Top"})]
    answers = together("select 1 from sites where org_id = %s and key = 'north' for update", (organisation.id,),
                       *(requests if first == "use" else reversed(requests)))
    used, renamed = answers if first == "use" else reversed(answers)
    assert renamed.status_code == 200
    assert used.status_code in (201, 422)
    db_session.expire_all()
    assert {w.building for w in db_session.query(Warehouse)} == {"Top", "South"}


@pytest.mark.parametrize("path, body, model", [
    ("/api/keys", {"label": "Gate"}, WarehouseKey),
    ("/api/inventory/assets", {"inventory_number": "PC-1", "network": "corporate"}, Asset),
    ("/api/stocktake/sessions", {"quarter": "2026-Q4"}, StocktakeSession),
])
@pytest.mark.parametrize("first", ["use", "delete"])
def test_a_room_used_while_it_is_deleted(call, db_session, rooms, path, body, model, first):
    requests = [call("POST", path, {**body, "warehouse_id": rooms[0]}), call("DELETE", f"/api/inventory/warehouses/{rooms[0]}")]
    answers = together(row("warehouses"), (rooms[0],), *(requests if first == "use" else reversed(requests)))
    used, deleted = answers if first == "use" else reversed(answers)
    assert (used.status_code, deleted.status_code) in ((201, 409), (409, 200), (400, 200)), (used.text, deleted.text)
    assert count(db_session, model) == (1 if used.status_code == 201 else 0)
