"""Sites, one of the lists at /api/reference, and the rooms and keys that hold their names."""

import pytest
from sqlalchemy import event

from app import starter
from app.models import (
    AppMeta, Asset, AssetType, AuditLog, KeyIssue, Site, StocktakeSession, User, Warehouse, WarehouseKey,
)
from app.seed import seed_key_registry, seed_sites, seed_warehouses

pytestmark = pytest.mark.usefixtures("_warehouses")  # North Store in North, South Annex in South

URL = "/api/reference/sites"
ROOMS = "/api/inventory/warehouses"


def _sites(client, headers):
    return client.get("/api/reference", headers=headers).json()["data"]["sites"]


def _names(client, headers):
    return [s["name"] for s in _sites(client, headers)]


def _rooms(client, headers):
    return {r["name"]: r for r in client.get(ROOMS, headers=headers).json()["data"]}


def _add_key(client, headers, site="North", label="Front door", **more):
    resp = client.post("/api/keys", json={"label": label, "site": site, **more}, headers=headers)
    assert resp.status_code == 201, resp.text
    return resp.json()["data"]


def _add_room(client, headers, name="Cage", building="North"):
    resp = client.post(ROOMS, json={"name": name, "building": building}, headers=headers)
    assert resp.status_code == 201, resp.text
    return resp.json()["data"]


# ---------- seeding ----------


def _pack(monkeypatch, **lists):
    monkeypatch.setattr("app.seed.pack_value", lambda name: lists.get(name, []))


def _start(db_session):
    """What a start of the app seeds, in its order."""
    for seed in (seed_warehouses, seed_key_registry, seed_sites):
        seed(db_session)
    db_session.expire_all()


def _held(db_session):
    return (
        {w.name: w.building for w in db_session.query(Warehouse)},
        {k.registry_no: k.site for k in db_session.query(WarehouseKey)},
        [s.name for s in db_session.query(Site).order_by(Site.sort)],
    )


PACK = {
    "WAREHOUSES": [("Attic", "East", "", ""), ("Vault", "East", "", "")],
    "KEY_REGISTRY": [(1, "Gate", "East"), (2, "Lift", "Pier")],
    "SITES": [("east", "EAST")],
}
ROOMS_BEFORE = {"North Store": "North", "South Annex": "South"}


def test_a_new_database_has_the_packs_sites_then_those_in_use(client, engineer_headers):
    own = [name for _, name in starter.SITES]
    assert _names(client, engineer_headers) == [*own, "North", "South"]


def test_the_first_start_seeds_rooms_and_keys_before_sites(db_session, monkeypatch):
    _pack(monkeypatch, **PACK)
    _start(db_session)
    assert _held(db_session) == (
        {**ROOMS_BEFORE, "Attic": "EAST", "Vault": "EAST"}, {1: "EAST", 2: "Pier"},
        ["EAST", "North", "South", "Pier"],
    )


def test_an_existing_database_keeps_its_edits_on_its_first_start(db_session, monkeypatch):
    _pack(monkeypatch, **PACK)
    db_session.add_all([
        Warehouse(name="Attic", building="Mill", note="Mine"),
        WarehouseKey(registry_no=1, label="My gate", site="Mill"),
        WarehouseKey(registry_no=2, label="My lift", site=""),
    ])
    db_session.commit()
    _start(db_session)
    rooms, keys, sites = _held(db_session)
    assert rooms == {**ROOMS_BEFORE, "Attic": "Mill", "Vault": "EAST"}
    assert keys == {1: "Mill", 2: "Pier"}  # an empty site is filled in, as every start did
    assert sites == ["EAST", "Mill", "North", "South", "Pier"]
    assert db_session.query(Warehouse).filter_by(name="Attic").one().note == "Mine"
    assert [k.label for k in db_session.query(WarehouseKey).order_by(WarehouseKey.registry_no)] == [
        "My gate", "My lift",
    ]


def test_sites_that_differ_only_in_capitals_or_spaces_are_one(db_session, monkeypatch):
    _pack(monkeypatch, SITES=[("north", "NORTH")])
    db_session.add_all([
        Warehouse(name="A", building="north"), Warehouse(name="B", building="Old  Mill"),
        WarehouseKey(label="1", site="OLD mill"), WarehouseKey(label="2", site=" Depot "),
        WarehouseKey(label="3", site=""), WarehouseKey(label="4", site="depot"),
    ])
    db_session.commit()
    _start(db_session)
    sites = _held(db_session)[2]
    assert sites[0] == "NORTH"
    assert sorted(n.casefold() for n in sites) == ["depot", "north", "old mill", "south"]
    assert {w.building for w in db_session.query(Warehouse)} <= set(sites)
    assert {k.site for k in db_session.query(WarehouseKey)} <= {*sites, ""}


def test_a_second_start_undoes_no_rename_or_delete(db_session, monkeypatch):
    _pack(monkeypatch, **PACK)
    _start(db_session)
    db_session.query(Warehouse).filter_by(name="Attic").delete()
    db_session.query(Warehouse).filter_by(name="Vault").update({"name": "Strongroom"})
    db_session.query(WarehouseKey).filter_by(registry_no=1).delete()
    db_session.query(WarehouseKey).filter_by(registry_no=2).update({"site": ""})
    db_session.query(Site).filter_by(name="Pier").delete()
    db_session.commit()
    before = _held(db_session)
    _start(db_session)
    assert _held(db_session) == before


def test_emptied_lists_stay_empty(db_session, monkeypatch):
    _pack(monkeypatch, **PACK)
    _start(db_session)
    for model in (Warehouse, WarehouseKey, Site):
        db_session.query(model).delete()
    db_session.commit()
    _start(db_session)
    assert _held(db_session) == ({}, {}, [])


@pytest.mark.parametrize("seed", [seed_warehouses, seed_key_registry, seed_sites])
def test_a_seeding_that_fails_runs_again_in_full(db_session, monkeypatch, seed):
    _pack(monkeypatch, **PACK)
    before = _held(db_session)
    with monkeypatch.context() as broken:
        broken.setattr(db_session, "commit", lambda: (_ for _ in ()).throw(RuntimeError("stopped")))
        with pytest.raises(RuntimeError):
            seed(db_session)
    db_session.rollback()
    assert _held(db_session) == before
    assert db_session.query(AppMeta).filter(AppMeta.key.like("%_seeded")).count() == 0
    _start(db_session)
    rooms, keys, sites = _held(db_session)
    assert (len(rooms), len(keys), len(sites)) == (4, 2, 4)


# ---------- the list ----------


def test_add_move_and_delete(client, admin_headers):
    made = client.post(URL, json={"name": "  West \t Wing "}, headers=admin_headers)
    assert made.status_code == 201
    assert made.json()["data"] == {"key": "west-wing", "name": "West Wing", "sort": 3}
    moved = client.patch(f"{URL}/west-wing", json={"sort": 0}, headers=admin_headers)
    assert moved.json()["data"]["sort"] == 0
    assert _names(client, admin_headers)[0] == "West Wing"
    assert client.delete(f"{URL}/west-wing", headers=admin_headers).status_code == 200
    assert "West Wing" not in _names(client, admin_headers)
    for resp in (
        client.patch(f"{URL}/west-wing", json={"name": "X"}, headers=admin_headers),
        client.delete(f"{URL}/west-wing", headers=admin_headers),
    ):
        assert (resp.status_code, resp.json()["detail"]) == (404, "Site not found")


def test_a_name_in_use_is_refused(client, admin_headers):
    for resp in (
        client.post(URL, json={"name": " north "}, headers=admin_headers),
        client.patch(f"{URL}/south", json={"name": "NORTH"}, headers=admin_headers),
    ):
        assert (resp.status_code, resp.json()["detail"]) == (409, "The name North is already used")


@pytest.mark.parametrize(
    "change", [{"name": ""}, {"name": " "}, {"name": "x" * 41}, {"name": None}, {"key": "other"}, {"colour": "red"}]
)
def test_values_that_cannot_be_kept_are_refused(client, admin_headers, change):
    assert client.post(URL, json={"name": "New", **change}, headers=admin_headers).status_code == 422
    assert client.patch(f"{URL}/north", json=change, headers=admin_headers).status_code == 422


def test_a_rename_reaches_the_rooms_and_keys(client, admin_headers, db_session):
    _add_key(client, admin_headers)
    _add_key(client, admin_headers, site="South", label="Back door")
    longest = "N" * 40
    for name in ("NORTH", longest):
        resp = client.patch(f"{URL}/north", json={"name": name}, headers=admin_headers)
        assert (resp.status_code, resp.json()["data"]["key"]) == (200, "north")
        assert _rooms(client, admin_headers)["North Store"]["building"] == name
        keys = client.get("/api/keys", headers=admin_headers).json()["data"]
        assert {k["label"]: k["site"] for k in keys} == {"Front door": name, "Back door": "South"}
    assert _rooms(client, admin_headers)["South Annex"]["building"] == "South"
    _add_key(client, admin_headers, site=longest, label="Side door")


def test_only_a_new_name_touches_the_rooms_and_keys(client, admin_headers, engine):
    def written(change):
        seen = []
        event.listen(engine, "before_cursor_execute", note := lambda conn, cur, sql, *rest: seen.append(sql))
        resp = client.patch(f"{URL}/north", json=change, headers=admin_headers)
        event.remove(engine, "before_cursor_execute", note)
        assert resp.status_code == 200
        return {t for t in ("warehouses", "warehouse_keys") if any(s.startswith(f"UPDATE {t} ") for s in seen)}

    assert written({"sort": 0}) == set()
    assert written({"name": "Far north", "sort": 2}) == {"warehouses", "warehouse_keys"}


def test_deleting_a_site_in_use_says_what_uses_it(client, admin_headers):
    def refusal():
        resp = client.delete(f"{URL}/north", headers=admin_headers)
        assert resp.status_code == 409
        return resp.json()["detail"]

    assert refusal() == "Used by 1 warehouse"
    for label in ("One", "Two"):
        _add_key(client, admin_headers, label=label)
    assert refusal() == "Used by 1 warehouse and 2 keys"
    client.delete(f"{ROOMS}/{_rooms(client, admin_headers)['North Store']['id']}", headers=admin_headers)
    assert refusal() == "Used by 2 keys"
    assert "North" in _names(client, admin_headers)


def test_only_administrators_change_the_sites(client, manager_headers):
    assert [r.status_code for r in (
        client.post(URL, json={"name": "New"}, headers=manager_headers),
        client.patch(f"{URL}/north", json={"name": "New"}, headers=manager_headers),
        client.delete(f"{URL}/north", headers=manager_headers),
    )] == [403, 403, 403]


def test_changes_are_in_the_history(client, admin_headers):
    client.post(URL, json={"name": "West"}, headers=admin_headers)
    client.patch(f"{URL}/west", json={"name": "Far west"}, headers=admin_headers)
    client.patch(f"{URL}/west", json={"name": "Far west"}, headers=admin_headers)  # changes nothing
    client.delete(f"{URL}/west", headers=admin_headers)
    rows = client.get("/api/access/history?kind=org", headers=admin_headers).json()["data"]
    assert [r["action"] for r in rows] == ["org_delete_site", "org_update_site", "org_create_site"]
    assert rows[1]["detail"]["before"]["name"] == "West"
    assert rows[1]["detail"]["after"]["name"] == "Far west"


# ---------- rooms and keys at a site ----------


def test_an_unknown_site_is_refused(client, manager_headers):
    room = _rooms(client, manager_headers)["North Store"]
    key = _add_key(client, manager_headers)
    for method, url, body in (
        ("post", ROOMS, {"name": "Cage", "building": "Nowhere"}),
        ("post", ROOMS, {"name": "Cage", "building": "north"}),
        ("patch", f"{ROOMS}/{room['id']}", {"building": "Nowhere"}),
        ("post", "/api/keys", {"label": "New", "site": "Nowhere"}),
        ("put", f"/api/keys/{key['id']}", {"label": "New", "site": "Nowhere"}),
    ):
        resp = getattr(client, method)(url, json=body, headers=manager_headers)
        assert (resp.status_code, resp.json()["detail"]) == (422, "Unknown site"), (method, url)
    assert set(_rooms(client, manager_headers)) == {"North Store", "South Annex"}
    assert _add_key(client, manager_headers, site="")["site"] == ""


def test_records_at_an_unlisted_site_can_be_saved_unchanged(client, manager_headers, db_session):
    room = _rooms(client, manager_headers)["North Store"]
    key = _add_key(client, manager_headers)
    db_session.query(Warehouse).update({"building": "Gone"})
    db_session.query(WarehouseKey).update({"site": "Gone"})
    db_session.commit()
    for body in ({"note": "Shelves"}, {"room": "9", "building": "Gone"}):
        resp = client.patch(f"{ROOMS}/{room['id']}", json=body, headers=manager_headers)
        assert (resp.status_code, resp.json()["data"]["building"]) == (200, "Gone")
    resp = client.put(
        f"/api/keys/{key['id']}", json={"label": "Renamed", "site": "Gone"}, headers=manager_headers
    )
    assert (resp.status_code, resp.json()["data"]["site"]) == (200, "Gone")


def test_a_room_changes_field_by_field(client, manager_headers):
    room = _rooms(client, manager_headers)["North Store"]
    url = f"{ROOMS}/{room['id']}"
    resp = client.patch(url, json={"building": "South", "room": "3"}, headers=manager_headers)
    assert resp.json()["data"] == {**room, "building": "South", "room": "3"}
    assert client.patch(url, json={"name": "North Store"}, headers=manager_headers).status_code == 200
    assert client.patch(url, json={"name": "South Annex"}, headers=manager_headers).status_code == 409
    for bad in ({"name": None}, {"name": ""}, {"building": "x" * 41}, {"building": None},
                {"room": "x" * 61}, {"note": "x" * 301}):
        assert client.patch(url, json=bad, headers=manager_headers).status_code == 422, bad
    assert client.patch(f"{ROOMS}/999", json={"room": "1"}, headers=manager_headers).status_code == 404


def test_a_room_in_use_cannot_be_deleted(client, manager_headers, db_session):
    def refusal(name):
        resp = client.delete(f"{ROOMS}/{rooms[name]['id']}", headers=manager_headers)
        assert resp.status_code == 409
        return resp.json()["detail"]

    rooms = {**_rooms(client, manager_headers), "Cage": _add_room(client, manager_headers)}
    me = db_session.query(User).first().id
    key = _add_key(client, manager_headers, warehouse_id=rooms["Cage"]["id"])
    db_session.add(KeyIssue(key_id=key["id"], holder="Kit", issued_by_id=me))
    db_session.add(Asset(inventory_number="PC-1", asset_type=AssetType.laptop, network="guest",
                         warehouse_id=rooms["North Store"]["id"]))
    db_session.add(StocktakeSession(warehouse_id=rooms["South Annex"]["id"], quarter="2026-Q1", started_by_id=me))
    db_session.commit()
    assert refusal("Cage") == "Used by 1 key"
    assert refusal("North Store") == "Used by 1 asset"
    assert refusal("South Annex") == "Used by 1 stocktake"
    _add_key(client, manager_headers, warehouse_id=rooms["North Store"]["id"])
    db_session.add(StocktakeSession(warehouse_id=rooms["North Store"]["id"], quarter="2026-Q1", started_by_id=me))
    db_session.commit()
    assert refusal("North Store") == "Used by 1 asset, 1 key and 1 stocktake"
    assert db_session.query(KeyIssue).count() == 1
    assert set(_rooms(client, manager_headers)) == set(rooms)


def test_an_empty_room_can_be_deleted(client, manager_headers, db_session):
    room = _add_room(client, manager_headers)
    client.patch(f"{ROOMS}/{room['id']}", json={"note": "Spare"}, headers=manager_headers)
    assert client.delete(f"{ROOMS}/{room['id']}", headers=manager_headers).status_code == 200
    assert client.delete(f"{ROOMS}/{room['id']}", headers=manager_headers).status_code == 404
    logged = db_session.query(AuditLog.action).filter(AuditLog.entity_type == "warehouse").order_by(AuditLog.id).all()
    assert [a for a, in logged] == ["create_warehouse", "update_warehouse", "delete_warehouse"]


def test_only_managers_write_rooms(client, engineer_headers, manager_headers):
    url = f"{ROOMS}/{_rooms(client, manager_headers)['North Store']['id']}"
    assert [r.status_code for r in (
        client.post(ROOMS, json={"name": "New", "building": "North"}, headers=engineer_headers),
        client.patch(url, json={"room": "2"}, headers=engineer_headers),
        client.delete(url, headers=engineer_headers),
    )] == [403, 403, 403]


@pytest.mark.parametrize(("path", "body"), [
    ("templates", {"name": "T", "asset_type": "laptop"}),
    ("assets", {"inventory_number": "PC-1", "warehouse_id": 1}),
    ("assets/1", {}),
])
def test_a_network_too_long_for_its_column_is_refused(client, manager_headers, path, body):
    send = client.patch if path == "assets/1" else client.post
    resp = send(f"/api/inventory/{path}", json={**body, "network": "x" * 21}, headers=manager_headers)
    assert resp.status_code == 422
    assert resp.json()["detail"][0]["loc"][-1] == "network"
