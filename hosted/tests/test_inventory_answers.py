"""Inventory, keys, stocktake and the lists of Admin answer as the self-hosted server does: the same
rows read by both, and the same requests made of both, each in an organisation of its own."""

from __future__ import annotations

import json
import re
from datetime import date, datetime, timedelta, timezone
from urllib.parse import quote

import pytest
from fastapi import HTTPException
from sqlalchemy.orm import sessionmaker

from app.db import make_engine
from app.models import (
    Asset,
    AssetMovement,
    AssetTemplate,
    AuditLog,
    KeyIssue,
    MovementKind,
    Network,
    Role,
    Site,
    Stage,
    StocktakeRecord,
    StocktakeSession,
    StorageLoan,
    TaskCategory,
    Warehouse,
    WarehouseKey,
)
from app.routes.reference import _new_key, _refuse_used_name
from app.routes.stocktake import match_asset
from app.security import create_access_token
from harness.plugin import self_hosted
from harness.stack import Organisation, api_address
from tests.conftest import make_user

AT = datetime(2026, 12, 1, 9, 30, 0, 123400, tzinfo=timezone.utc)


@pytest.fixture()
def stock(client, db_session):
    """Two rooms with a little of everything, and moments with and without a fraction."""
    ann = make_user(db_session, "ann@example.com", role=Role.admin, name="Ann Tan")
    bo = make_user(db_session, "bo@example.com", role=Role.assistant, name="Bo Lim")
    rooms = [Warehouse(name="Store", building="North", room="1", note='a "note" é'), Warehouse(name="Annex", building="South")]
    template = AssetTemplate(name="Laptop", network="corporate", asset_type="laptop", model="X1")
    db_session.add_all([*rooms, template])
    db_session.flush()
    assets = [Asset(inventory_number=number, network=network, warehouse_id=rooms[n % 2].id, template_id=template.id if n == 1 else None,
                    barcode=barcode, rfid_tag=tag, is_storage_device=n > 2, notes="line\nline \\ 100%", stage=Stage.ready if n else Stage.new,
                    assigned_to="Ana" if n else "", updated_at=AT.replace(microsecond=n * 1200))
              for n, (number, network, barcode, tag) in enumerate([
                  ("PC-1", "corporate", "B1", "R1"), ("PC-2", "guest", "PC-1", "B1"), ("pc_30", "guest", "", "PC-2"),
                  ("USB-4", "corporate", "", ""), ("USB-5", "gone", "", "")])]
    key, spare = WarehouseKey(label="Gate", registry_no=3, warehouse_id=rooms[0].id, copies=3), WarehouseKey(label="Attic", site="North")
    sessions = [StocktakeSession(warehouse_id=rooms[0].id, quarter="2026-Q3", started_by_id=ann.id, started_at=AT, closed_at=AT + timedelta(hours=1)),
                StocktakeSession(warehouse_id=rooms[0].id, quarter="2026-Q4", started_by_id=ann.id, started_at=AT + timedelta(days=1))]
    db_session.add_all([*assets, key, spare, *sessions])
    db_session.flush()
    db_session.add_all([
        *(AssetMovement(asset_id=assets[0].id, kind=kind, actor_id=actor, from_value="a", to_value="b", at=AT)
          for kind, actor in ((MovementKind.created, ann.id), (MovementKind.stage, None), (MovementKind.tagged, bo.id))),
        StorageLoan(asset_id=assets[3].id, borrower="Cy", issued_by_id=ann.id, issued_at=AT, due_back=date(2026, 12, 9)),
        StorageLoan(asset_id=assets[4].id, borrower="Di", issued_by_id=bo.id, issued_at=AT + timedelta(1), returned_at=AT + timedelta(2)),
        KeyIssue(key_id=key.id, holder="Ed", issued_by_id=bo.id, issued_at=AT + timedelta(1), due_back=date(2026, 12, 9)),
        KeyIssue(key_id=key.id, holder="Flo", issued_by_id=ann.id, issued_at=AT),
        KeyIssue(key_id=key.id, holder="Gus", issued_by_id=ann.id, issued_at=AT, returned_at=AT),
        StocktakeRecord(session_id=sessions[1].id, asset_id=assets[2].id, raw_heard="30"),
    ])
    db_session.commit()
    return ann, bo, rooms, assets, sessions


def test_what_is_read(stock, same_answer):
    ann, bo, rooms, assets, sessions = stock
    paths = ["/api/reference", "/api/keys", f"/api/keys?warehouse_id={rooms[0].id}", "/api/stocktake/sessions",
             "/api/inventory/warehouses", "/api/inventory/templates", "/api/inventory/loans", "/api/inventory/loans?open_only=1",
             f"/api/inventory/assets/{assets[0].id}/movements", f"/api/inventory/assets/{assets[1].id}/movements", "/api/inventory/assets/0/movements",
             *(f"/api/stocktake/sessions/{s.id}/variance" for s in sessions), "/api/stocktake/sessions/0/variance"]
    for query in ("", f"?warehouse_id={rooms[1].id}", "?warehouse_id=0", "?network=guest", "?network=", "?stage=new", "?is_storage_device=true",
                  "?is_storage_device=false", "?q=", "?q=pc", "?q=c_", "?q=%25", "?q=5%5C", "?q=ANA", "?q=b1&network=guest&stage=ready", "?q=%27"):
        paths.append(f"/api/inventory/assets{query}")
    for person in (ann, bo):
        for path in paths:
            same_answer(person, path)


@pytest.mark.parametrize("code", ["PC-1", "PC-2", "B1", "R1", "pc-1", " B1 ", "B1\x1d", "\ufeffB1", " ", "a/b", "nothing's", "é", "%"])
def test_what_is_scanned(stock, same_answer, code):
    same_answer(stock[0], f"/api/inventory/scan/{quote(code, safe='')}")


NUMBERS = ["LT-00123", "PC-00123", "lt 5000", "LT5000", "AB00002726", "X 9.99/9_9", "Straße 7777", "no digits", "-- ", "1234", "A1234", "B1234",
           "C1234", "D1234", "E1234", "F1234", "G1234", "LT\u00a08888"]
HEARD = [*NUMBERS, "lt00123", "00123", "0 0 1 2 3", "2726", "123", "x99999", "99999", "  LT-00123 ", "lt-5000", "5000", "LT_5000", "strasse7777", "STRAßE7777",
         "--", "-", "NO DIGITS", "234", "01234", "lt8888", "LT\u20098888", "\x1fLT-00123\x1f", "a\\d+", "77 77", "?", "00002726", "1 2 3 4 5"]


def test_which_asset_is_heard(client, db_session, admin_headers):
    room = Warehouse(name="Store", building="North")
    db_session.add_all([room, Warehouse(name="Annex", building="South")])
    db_session.flush()
    assets = [Asset(inventory_number=number, network="corporate", warehouse_id=room.id) for number in NUMBERS]
    db_session.add_all(assets)
    db_session.commit()
    session = client.post("/api/stocktake/sessions", json={"warehouse_id": room.id, "quarter": "2026-Q4"}, headers=admin_headers).json()["data"]["id"]
    for heard in HEARD:
        data = client.post(f"/api/stocktake/sessions/{session}/sight", json={"heard": heard}, headers=admin_headers).json()["data"]
        match, candidates = match_asset(heard, assets)
        assert (data["asset"] or {}).get("inventory_number") == (match.inventory_number if match else None), heard
        assert [a["inventory_number"] for a in data["candidates"]] == [a.inventory_number for a in candidates], heard


NAMES = ["Guest", "GUEST", "Straße", "STRASSE", "strasse", "ı", "i", "I", "Σίσυφος", "ΣΊΣΥΦΟΣ", "Café  one", "CAFE\u0301 ONE", "日本", "中文", "!!!", "ﬁn ①",
         "a very long name of a network", "a very long name of a printer", "a very long name of another", "nineteen-letters-ab c", "ẞ", "ss", "K", "k",
         "-x-", "x", "x!", "x?"]


def test_the_keys_and_the_names_of_a_list(client, admin_headers):
    """What the function makes of each name is what the Python makes of it, with the same names before it."""
    held = {c["key"]: c["name"] for c in client.get("/api/reference", headers=admin_headers).json()["data"]["categories"]}
    for name in NAMES:
        got = client.post("/api/reference/categories", json={"name": name}, headers=admin_headers)
        tidy = " ".join(name.split())
        try:
            _refuse_used_name(tidy, list(held.values()))
        except HTTPException as refused:
            assert (got.status_code, got.json()["detail"]) == (409, refused.detail), name
            continue
        assert got.status_code == 201, (name, got.text)
        assert got.json()["data"]["key"] == _new_key(tidy, held, "category"), name
        held[got.json()["data"]["key"]] = tidy


# ---------- the same requests of both ----------


def script(ask):
    """A day's work in Inventory. `ask` returns the answer's data, or None for a refusal."""
    for name in ("North", "South", "north"):
        ask("POST", "/api/reference/sites", {"name": name})
    ask("PATCH", "/api/reference/sites/south", {"sort": 0})
    ask("PATCH", "/api/reference/sites/south", {"name": None})
    ask("PATCH", "/api/reference/sites/nowhere", {"name": None})
    ask("POST", "/api/reference/networks", {"name": "Lab net", "colour": "red", "classification": "Secret"})
    ask("PATCH", "/api/reference/networks/lab-net", {"name": "Lab", "colour": "amber", "sort": 0})
    ask("PATCH", "/api/reference/networks/lab-net", {"colour": "amber"})
    room = ask("POST", "/api/inventory/warehouses", {"name": "Store", "building": "North"})["id"]
    ask("POST", "/api/inventory/warehouses", {"name": "Store", "building": "North"})
    ask("POST", "/api/inventory/warehouses", {"name": "Cage", "building": "East"})
    other = ask("POST", "/api/inventory/warehouses", {"name": "Annex", "building": "South", "note": "Dry"})["id"]
    for change in ({"building": "East"}, {"name": "Annex"}, {"name": "Store"}, {"note": None}, {"room": "2", "note": ""}, {}):
        ask("PATCH", f"/api/inventory/warehouses/{other}", change)
    laptop = {"name": "Laptop", "network": "lab-net", "asset_type": "laptop", "model": "X1", "os": "Linux"}
    template = ask("POST", "/api/inventory/templates", laptop)["id"]
    ask("POST", "/api/inventory/templates", laptop)
    spare = ask("POST", "/api/inventory/templates", {**laptop, "name": "Spare"})["id"]
    for change in ({"name": "Laptop"}, {"network": "none"}, {"notes": "New", "is_project_template": True, "project_name": "Move"}):
        ask("PUT", f"/api/inventory/templates/{spare}", {**laptop, "name": "Spare", **change})
    batch = f"/api/inventory/assets/from-template/{template}"
    made = ask("POST", batch, {"warehouse_id": room, "inventory_numbers": [" PC-9 ", "PC-1", " ", "PC-5"]})
    for numbers in (["PC-1"], ["A", " A"], [" "], ["B"]):
        ask("POST", batch, {"warehouse_id": room if numbers != ["B"] else 0, "inventory_numbers": numbers})
    ask("DELETE", f"/api/inventory/templates/{template}")
    ask("DELETE", f"/api/inventory/templates/{spare}")
    usb = {"inventory_number": " USB-1 ", "network": "lab-net", "warehouse_id": room, "is_storage_device": True, "barcode": " B1 "}
    asset = ask("POST", "/api/inventory/assets", usb)["id"]
    for change in ({}, {"inventory_number": "USB-2"}, {"inventory_number": "USB-2", "barcode": "", "network": "x"}, {"inventory_number": "U", "barcode": "", "template_id": 0},
                   {"inventory_number": "U", "warehouse_id": 0}):
        ask("POST", "/api/inventory/assets", {**usb, **change})
    pc = made[0]["id"]
    for change in ({"barcode": "B1"}, {"barcode": " B2 ", "rfid_tag": "R2"}, {"barcode": None}, {"assigned_to": "Ana"}, {"assigned_to": "Ana", "os": "BSD"},
                   {"assigned_to": None}, {"warehouse_id": other}, {"warehouse_id": None}, {"warehouse_id": 0}, {"network": None}, {"network": "x"},
                   {"inventory_number": " PC-1 "}, {"inventory_number": " "}, {"inventory_number": "PC-10", "notes": "n", "is_storage_device": None}, {}):
        ask("PATCH", f"/api/inventory/assets/{pc}", change)
    for stage, override in (("ready", False), ("imaging", False), ("written_off", True), ("written_off", True), ("new", False)):
        ask("POST", f"/api/inventory/assets/{pc}/stage", {"stage": stage, "override": override})
    ask("POST", "/api/inventory/loans", {"asset_id": pc, "borrower": "Bo"})
    loan = ask("POST", "/api/inventory/loans", {"asset_id": asset, "borrower": "B" * 200, "due_back": "2026-12-30"})["id"]
    ask("POST", "/api/inventory/loans", {"asset_id": asset, "borrower": "Cy"})
    for _ in range(2):
        ask("POST", f"/api/inventory/loans/{loan}/return")
    ask("DELETE", f"/api/inventory/assets/{asset}")
    session = ask("POST", "/api/stocktake/sessions", {"warehouse_id": room, "quarter": "2026-Q4"})["id"]
    ask("POST", "/api/stocktake/sessions", {"warehouse_id": room, "quarter": "2026-Q4"})
    ask("POST", "/api/stocktake/sessions", {"warehouse_id": 0, "quarter": "2026-Q4"})
    for heard in ("usb1", "USB 1", "77777"):
        ask("POST", f"/api/stocktake/sessions/{session}/sight", {"heard": heard, "method": "voice"})
    ask("GET", f"/api/stocktake/sessions/{session}/variance")
    for _ in range(2):
        ask("POST", f"/api/stocktake/sessions/{session}/close")
    ask("POST", f"/api/stocktake/sessions/{session}/sight", {"heard": "usb1"})
    key = ask("POST", "/api/keys", {"label": "Gate", "registry_no": 7, "site": "North", "warehouse_id": other, "copies": 1})["id"]
    for change in ({"registry_no": 7}, {"site": "East"}, {"warehouse_id": 0}):
        ask("POST", "/api/keys", {"label": "Door", **change})
    ask("PUT", f"/api/keys/{key}", {"label": "Gate 2", "registry_no": 7, "site": "South"})
    ask("PUT", f"/api/keys/{key}", {"label": "Gate 2", "site": "East"})
    issue = ask("POST", f"/api/keys/{key}/issue", {"holder": "Ana", "due_back": "2026-12-30"})["open_issues"][0]["id"]
    ask("POST", f"/api/keys/{key}/issue", {"holder": "Bo"})
    ask("DELETE", f"/api/keys/{key}")
    for _ in range(2):
        ask("POST", f"/api/keys/issues/{issue}/return")
    ask("PATCH", "/api/reference/sites/south", {"name": "Far south"})
    for path in ("reference/sites/north", "reference/sites/south", "reference/networks/lab-net", "reference/networks/guest", "reference/categories/none",
                 f"inventory/warehouses/{room}", f"inventory/warehouses/{other}", f"inventory/assets/{pc}", f"keys/{key}", f"keys/{key}"):
        ask("DELETE", f"/api/{path}")
    for path in ("reference", "keys", "inventory/warehouses", "inventory/assets", "inventory/templates", "inventory/loans", "stocktake/sessions",
                 *(f"inventory/assets/{a['id']}/movements" for a in made), f"inventory/assets/{asset}/movements"):
        ask("GET", f"/api/{path}")


MOMENT = re.compile(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{6})?\+00:00")


# the field that only a row of this table shows, in this order
TABLE_OF = {"email": "user", "inventory_number": "asset", "borrower": "loan", "building": "warehouse", "is_project_template": "template",
            "holder": "issue", "copies": "key", "quarter": "session", "from_value": "movement"}


def plain(found, seen: dict, field="", table=""):
    """Without what differs from one organisation to the next: a row's number is its place among those
    seen of its own table, since every table counts for itself, and a moment is only whether there is one."""
    if isinstance(found, dict):
        own = next((name for shown, name in TABLE_OF.items() if shown in found), "")
        assert own or "id" not in found, f"which table is this of? {sorted(found)}"
        return {name: plain(value, seen, name, own) for name, value in found.items()}
    if isinstance(found, list):
        return [plain(item, seen, field, table) for item in found]
    if isinstance(found, int) and (field == "id" or field.endswith("_id")):
        numbers = seen.setdefault(table if field == "id" else field.removesuffix("_id"), {})
        return f"row {numbers.setdefault(found, len(numbers))}"
    return "a moment" if isinstance(found, str) and MOMENT.fullmatch(found) else found


def told(client, headers) -> list:
    answers = []

    def ask(method, path, body=None):
        got = client.request(method, path, json=body, headers=headers)
        answers.append((method, re.sub(r"\d+", "#", path), body and sorted(body), got.status_code, got.json()))
        return got.json().get("data")

    script(ask)
    return answers


def but_the_room(answer: tuple) -> list:
    """The self-hosted server answers a move with the room that the asset or key was in before: its
    session keeps the row it had read. The function names the new one (test_a_move_names_the_new_room)."""
    method, path, sent, code, said = answer
    if code == 200 and (method, path) in (("PATCH", "/api/inventory/assets/#"), ("PUT", "/api/keys/#")):
        said = {**said, "data": {name: value for name, value in said["data"].items() if name != "warehouse"}}
    return [method, path, sent, code, said]


def test_a_move_names_the_new_room(client, admin_headers, stock):
    _, _, (_, annex), (asset, *_), _ = stock
    key = client.get("/api/keys", headers=admin_headers).json()["data"][0]
    moved = client.patch(f"/api/inventory/assets/{asset.id}", json={"warehouse_id": annex.id}, headers=admin_headers)
    assert moved.json()["data"]["warehouse"]["name"] == "Annex"
    for room, name in ((annex.id, "Annex"), (None, None)):
        put = client.put(f"/api/keys/{key['id']}", json={"label": "Gate", "warehouse_id": room}, headers=admin_headers)
        assert (put.json()["data"]["warehouse"] or {}).get("name") == name


def history(db) -> list:
    lines = [("audit", a.action, a.entity_type, a.entity_id is None, json.loads(a.detail)) for a in db.query(AuditLog).order_by(AuditLog.id)]
    return lines + [("moved", m.kind.value, m.from_value, m.to_value, m.note) for m in db.query(AssetMovement).order_by(AssetMovement.id)]


def rows(db) -> list:
    held = []
    for model, order in ((Network, "key"), (Site, "key"), (TaskCategory, "key"), (Warehouse, "name"), (Asset, "inventory_number"), (WarehouseKey, "label")):
        held.append(sorted(getattr(row, order) for row in db.query(model)))
    return held


def test_the_same_requests_of_both(client, db_session, admin_headers):
    mine = told(client, admin_headers)
    theirs = Organisation()
    theirs.seed()
    database = make_engine(api_address(theirs.id), pool_size=2)
    with sessionmaker(bind=database)() as db, self_hosted(database) as other:
        person = make_user(db, "head@example.com", role=Role.admin)
        token = create_access_token(person.id, person.role.value, version=person.token_version)
        expected = told(other, {"Authorization": f"Bearer {token}"})
        assert len(mine) == len(expected) > 100
        seen_mine, seen_theirs = {}, {}
        for got, wanted in zip(mine, expected):
            assert plain(but_the_room(got), seen_mine) == plain(but_the_room(wanted), seen_theirs), got[:3]
        assert history(db_session) == history(db)
        assert rows(db_session) == rows(db)
    database.dispose()
