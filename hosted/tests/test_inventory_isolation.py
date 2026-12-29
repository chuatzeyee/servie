"""One organisation's administrator against another's inventory, keys, stocktakes and lists: every
endpoint of these modules, with the numbers and the names of the other's rows."""

from __future__ import annotations

import json
import re

import psycopg
import pytest
from sqlalchemy.orm import sessionmaker

from app.db import make_engine
from app.models import (
    Asset,
    AssetTemplate,
    KeyIssue,
    Network,
    Role,
    Site,
    StocktakeSession,
    StorageLoan,
    Task,
    TaskCategory,
    Warehouse,
    WarehouseKey,
)
from harness.client import CONTRACT
from harness.stack import Organisation, api_address, owner
from tests.conftest import make_user

MODULES = ("inventory", "stocktake", "keys", "reference")
ENDPOINTS = [key for key, entry in CONTRACT.items() if entry["module"] in MODULES]
TABLES = ("networks", "sites", "task_categories", "tasks", "warehouses", "asset_templates", "assets", "asset_movements", "storage_loans",
          "warehouse_keys", "key_issues", "stocktake_sessions", "stocktake_records", "audit_logs")
MARK = "Zanzibar"
# what makes no use of a row of the other's: a new row of one's own
OWN = {"POST /api/reference/networks", "POST /api/reference/sites", "POST /api/reference/categories"}


@pytest.fixture()
def theirs():
    """Another organisation's rows, all with the same word in them, by the name of the path's part."""
    organisation = Organisation()
    organisation.seed()
    database = make_engine(api_address(organisation.id), pool_size=1)
    with sessionmaker(bind=database, expire_on_commit=False)() as db:
        zoe = make_user(db, "zoe@example.com", role=Role.admin, name=f"{MARK} Zoe")
        network, site, category = Network(key="zanzibar", name=MARK, colour="red"), Site(key="zanzibar", name=MARK), TaskCategory(key="zanzibar", name=MARK)
        room = Warehouse(name=f"{MARK} store", building=MARK)
        template = AssetTemplate(name=f"{MARK} laptop", network="zanzibar", asset_type="laptop")
        db.add_all([network, site, category, room, template, Task(title=MARK, owner_id=zoe.id, category="zanzibar")])
        db.flush()
        asset, device = (Asset(inventory_number=f"{MARK}-100{n}", network="zanzibar", warehouse_id=room.id, barcode=f"{MARK}{n}", is_storage_device=True) for n in (1, 2))
        key, session = WarehouseKey(label=f"{MARK} gate", registry_no=7, site=MARK, warehouse_id=room.id, copies=5), StocktakeSession(warehouse_id=room.id, quarter="2026-Q4", started_by_id=zoe.id)
        db.add_all([asset, device, key, session])
        db.flush()
        loan, issue = StorageLoan(asset_id=device.id, borrower=MARK, issued_by_id=zoe.id), KeyIssue(key_id=key.id, holder=MARK, issued_by_id=zoe.id)
        db.add_all([loan, issue])
        db.commit()
        yield organisation, {"warehouse_id": room.id, "template_id": template.id, "asset_id": asset.id, "loan_id": loan.id, "key_id": key.id,
                             "issue_id": issue.id, "session_id": session.id, "key": "zanzibar", "code": f"{MARK}1"}
    database.dispose()


def held(organisation) -> dict[str, list]:
    return {table: owner().execute(f"select to_jsonb(t)::text from servie.{table} t where org_id = %s order by 1", (organisation.id,)).fetchall()
            for table in TABLES}


def bodies(ids: dict) -> dict[str, dict]:
    asset = {"inventory_number": f"{MARK}-1001", "network": "corporate", "warehouse_id": ids["warehouse_id"], "template_id": ids["template_id"]}
    template = {"name": f"{MARK} laptop", "network": "zanzibar", "asset_type": "laptop"}
    return {
        "POST /api/inventory/warehouses": {"name": "Mine", "building": MARK},
        "PATCH /api/inventory/warehouses/{warehouse_id}": {"note": "x"},
        "POST /api/inventory/templates": template,
        "PUT /api/inventory/templates/{template_id}": template,
        "POST /api/inventory/assets": asset,
        "POST /api/inventory/assets/from-template/{template_id}": {"warehouse_id": ids["warehouse_id"], "inventory_numbers": ["A"]},
        "PATCH /api/inventory/assets/{asset_id}": {"notes": "x"},
        "POST /api/inventory/assets/{asset_id}/stage": {"stage": "imaging", "override": True},
        "POST /api/inventory/loans": {"asset_id": ids["asset_id"], "borrower": "x"},
        "POST /api/stocktake/sessions": {"warehouse_id": ids["warehouse_id"], "quarter": "2026-Q4"},
        "POST /api/stocktake/sessions/{session_id}/sight": {"heard": "1001"},
        "POST /api/keys": {"label": "Mine", "warehouse_id": ids["warehouse_id"], "site": MARK},
        "PUT /api/keys/{key_id}": {"label": "Mine"},
        "POST /api/keys/{key_id}/issue": {"holder": "x"},
        "POST /api/reference/networks": {"name": "Zanzibar", "colour": "red"},
        "PATCH /api/reference/networks/{key}": {"name": "Mine"},
        "POST /api/reference/sites": {"name": "Zanzibar"},
        "PATCH /api/reference/sites/{key}": {"name": "Mine"},
        "POST /api/reference/categories": {"name": "Zanzibar"},
        "PATCH /api/reference/categories/{key}": {"name": "Mine"},
    }


def test_no_endpoint_is_forgotten():
    assert len(ENDPOINTS) == 40


@pytest.mark.parametrize("endpoint", ENDPOINTS)
def test_the_others_rows_are_neither_shown_nor_changed(client, admin_headers, theirs, endpoint):
    organisation, ids = theirs
    before = held(organisation)
    method, path = endpoint.split(" ")
    filled = re.sub(r"\{(\w+)(:path)?\}", lambda part: str(ids[part[1]]), path)
    got = client.request(method, filled, json=bodies(ids).get(endpoint), headers=admin_headers)
    if endpoint in OWN:  # the other's name is free here
        assert got.status_code == 201, got.text
    elif "{" in path:
        assert got.status_code == 404, got.text
    elif method == "POST":
        assert got.status_code in (400, 404, 422), got.text
    else:
        assert got.status_code == 200, got.text
    if endpoint not in OWN and "{code" not in path:  # which says the code that was sent
        assert MARK.lower() not in got.text.lower()
    assert held(organisation) == before


@pytest.mark.parametrize("query", ["warehouse_id={warehouse_id}", "network=zanzibar", "q=zanzibar"])
def test_a_search_finds_nothing_of_the_others(client, admin_headers, theirs, query):
    assert client.get(f"/api/inventory/assets?{query.format(**theirs[1])}", headers=admin_headers).json()["data"] == []


def test_a_reference_to_the_others_rows_is_refused(client, db_session, admin_headers, theirs):
    """One's own row that would point at theirs: the template of an asset, the room of an asset and of a key."""
    organisation, ids = theirs
    room = Warehouse(name="Mine", building="Mine")
    db_session.add(room)
    db_session.flush()
    asset, key = Asset(inventory_number="PC-1", network="corporate", warehouse_id=room.id), WarehouseKey(label="Mine")
    db_session.add_all([asset, key])
    db_session.commit()
    before = held(organisation)
    new = {"inventory_number": "PC-2", "network": "corporate", "warehouse_id": room.id, "template_id": ids["template_id"]}
    for method, path, body, code in (
        ("POST", "/api/inventory/assets", new, 409),
        ("PATCH", f"/api/inventory/assets/{asset.id}", {"warehouse_id": ids["warehouse_id"]}, 400),
        ("PATCH", f"/api/inventory/assets/{asset.id}", {"network": "zanzibar"}, 422),
        ("PUT", f"/api/keys/{key.id}", {"label": "Mine", "warehouse_id": ids["warehouse_id"]}, 400),
        ("PUT", f"/api/keys/{key.id}", {"label": "Mine", "site": MARK}, 422),
        ("PATCH", f"/api/inventory/warehouses/{room.id}", {"building": MARK}, 422),
    ):
        got = client.request(method, path, json=body, headers=admin_headers)
        assert got.status_code == code, (path, got.text)
        assert "zanzibar" not in json.dumps(got.json()).lower()
    assert held(organisation) == before


def test_a_rename_touches_no_row_that_keeps_its_name(client, db_session, admin_headers, organisation):
    """The rooms and keys are written only when the site has a new name, and only those that are there."""
    db_session.add_all([Site(key="north", name="North", sort=0), Site(key="south", name="South", sort=1),
                        Warehouse(name="Store", building="North"), Warehouse(name="Annex", building="South"), WarehouseKey(label="Gate", site="North")])
    db_session.commit()

    def versions() -> list:
        with psycopg.connect(api_address(organisation.id)) as db:
            return db.execute("select name, xmin::text from warehouses union all select label, xmin::text from warehouse_keys order by 1").fetchall()

    before = versions()
    assert client.patch("/api/reference/sites/north", json={"sort": 1}, headers=admin_headers).status_code == 200
    assert versions() == before
    assert client.patch("/api/reference/sites/north", json={"name": "Far north"}, headers=admin_headers).status_code == 200
    assert {name for name, _ in set(versions()) - set(before)} == {"Store", "Gate"}
