"""The lists an administrator edits: /api/reference. Networks here, sites in test_sites.py, task
categories in test_categories.py."""

import json

import pytest

from app import pack, starter
from app.models import AppMeta, Asset, AssetTemplate, AuditLog, Network, NetworkColour, Role
from app.seed import seed_networks
from tests.conftest import make_user

pytestmark = pytest.mark.usefixtures("_warehouses")

URL = "/api/reference/networks"


def _networks(client, headers):
    resp = client.get("/api/reference", headers=headers)
    assert resp.status_code == 200, resp.text
    return resp.json()["data"]["networks"]


def _add(client, headers, name, colour="green", **more):
    resp = client.post(URL, json={"name": name, "colour": colour, **more}, headers=headers)
    assert resp.status_code == 201, resp.text
    return resp.json()["data"]


def _asset_body(client, headers, number="PC-1", network="guest"):
    store = client.get("/api/inventory/warehouses", headers=headers).json()["data"][0]["id"]
    return {"inventory_number": number, "network": network, "warehouse_id": store}


def _add_asset(client, headers, number="PC-1", network="guest"):
    resp = client.post(
        "/api/inventory/assets", json=_asset_body(client, headers, number, network), headers=headers
    )
    assert resp.status_code == 201, resp.text
    return resp.json()["data"]


def _add_template(client, headers, name="Standard laptop", network="guest"):
    resp = client.post(
        "/api/inventory/templates",
        json={"name": name, "network": network, "asset_type": "laptop"},
        headers=headers,
    )
    assert resp.status_code == 201, resp.text
    return resp.json()["data"]


# ---------- seeding ----------


def test_starter_networks():
    assert [row[:2] for row in starter.NETWORKS] == [
        ("corporate", "Corporate"), ("guest", "Guest"), ("lab", "Lab"),
    ]
    assert all(classification == "" for *_, classification in starter.NETWORKS)
    assert [NetworkColour(row[2]).value for row in starter.NETWORKS] == ["amber", "green", "red"]


def test_a_new_database_has_the_packs_networks_in_order(client, engineer_headers):
    assert _networks(client, engineer_headers) == [
        {"key": key, "name": name, "colour": colour, "classification": classification, "sort": i}
        for i, (key, name, colour, classification) in enumerate(pack.value("NETWORKS"))
    ]


def test_seeding_never_restores_a_deleted_network(client, admin_headers, db_session):
    assert client.delete(f"{URL}/guest", headers=admin_headers).status_code == 200
    seed_networks(db_session)
    assert [n["key"] for n in _networks(client, admin_headers)] == ["corporate", "lab"]


def test_an_emptied_list_stays_empty(client, admin_headers, db_session):
    for key in ("corporate", "guest", "lab"):
        assert client.delete(f"{URL}/{key}", headers=admin_headers).status_code == 200
    seed_networks(db_session)
    assert _networks(client, admin_headers) == []


def test_seeding_records_itself(db_session):
    seed_networks(db_session)
    assert db_session.get(AppMeta, "networks_seeded") is not None
    assert db_session.query(Network).count() == 3


# ---------- reading ----------


def test_any_signed_in_user_reads_the_lists(client, assistant_headers):
    data = client.get("/api/reference", headers=assistant_headers).json()["data"]
    assert set(data) == {"networks", "sites", "categories"}


def test_reading_needs_a_sign_in(client):
    assert client.get("/api/reference").status_code == 401


# ---------- adding ----------


def test_an_added_network_goes_last_and_can_be_used(client, admin_headers):
    made = _add(client, admin_headers, "  Factory Floor ", "red", classification="Internal")
    assert made == {
        "key": "factory-floor", "name": "Factory Floor", "colour": "red",
        "classification": "Internal", "sort": 3,
    }
    assert _networks(client, admin_headers)[-1] == made
    assert _add_asset(client, admin_headers, network="factory-floor")["network"] == "factory-floor"


@pytest.mark.parametrize(
    ("name", "key"),
    [
        ("Café Wi-Fi (3rd floor)", "cafe-wi-fi-3rd-floor"),
        ("Manufacturing and engineering", "manufacturing-and-en"),
        ("Building services 123 x", "building-services-12"),
        ("Nineteen characters x", "nineteen-characters"),
        ("5G", "5g"),
        ("安全", "network"),
        ("***", "network"),
    ],
)
def test_the_key_comes_from_the_name(client, admin_headers, name, key):
    made = _add(client, admin_headers, name)
    assert (made["key"], made["name"]) == (key, name)
    assert len(made["key"]) <= 20


def test_keys_stay_unique_within_twenty_characters(client, admin_headers):
    names = ("Manufacturing and engineering", "Manufacturing and energy", "Manufacturing and ends",
             "安全", "网络")
    assert [_add(client, admin_headers, n)["key"] for n in names] == [
        "manufacturing-and-en", "manufacturing-and-2", "manufacturing-and-3", "network", "network-2",
    ]


@pytest.mark.parametrize("name", ["Guest", "guest", " GUEST "])
def test_a_name_in_use_is_refused(client, admin_headers, name):
    resp = client.post(URL, json={"name": name, "colour": "green"}, headers=admin_headers)
    assert resp.status_code == 409
    assert resp.json()["detail"] == "The name Guest is already used"
    assert client.patch(
        f"{URL}/corporate", json={"name": name}, headers=admin_headers
    ).status_code == 409


def test_runs_of_white_space_in_a_name_become_one_space(client, admin_headers):
    made = _add(client, admin_headers, "  Factory \t\n\u00a0 floor ")
    assert (made["key"], made["name"]) == ("factory-floor", "Factory floor")
    resp = client.post(
        URL, json={"name": "factory    floor", "colour": "green"}, headers=admin_headers
    )
    assert (resp.status_code, resp.json()["detail"]) == (409, "The name Factory floor is already used")
    resp = client.patch(f"{URL}/guest", json={"name": "Factory   Floor"}, headers=admin_headers)
    assert resp.status_code == 409
    resp = client.patch(f"{URL}/guest", json={"name": "Guest   house"}, headers=admin_headers)
    assert resp.json()["data"]["name"] == "Guest house"
    assert client.post(
        URL, json={"name": "a" + " " * 70 + "b", "colour": "green"}, headers=admin_headers
    ).status_code == 201


@pytest.mark.parametrize(
    "change",
    [
        {"name": ""}, {"name": "   "}, {"name": "x" * 61}, {"name": "bell\x07"}, {"name": None},
        {"colour": "#ff0000"}, {"colour": "purple"}, {"colour": ""}, {"colour": None},
        {"classification": "x" * 41}, {"classification": None}, {"key": "other"},
    ],
)
def test_values_that_cannot_be_kept_are_refused(client, admin_headers, change):
    body = {"name": "New", "colour": "green", **change}
    assert client.post(URL, json=body, headers=admin_headers).status_code == 422
    assert client.patch(f"{URL}/guest", json=change, headers=admin_headers).status_code == 422


# ---------- changing ----------


def test_a_rename_leaves_the_key_and_the_assets_in_place(client, admin_headers):
    asset = _add_asset(client, admin_headers)
    resp = client.patch(f"{URL}/guest", json={"name": "Visitors"}, headers=admin_headers)
    assert resp.status_code == 200
    assert (resp.json()["data"]["key"], resp.json()["data"]["name"]) == ("guest", "Visitors")
    found = client.get("/api/inventory/assets?network=guest", headers=admin_headers).json()["data"]
    assert [a["id"] for a in found] == [asset["id"]]


def test_a_name_can_change_its_capitals(client, admin_headers):
    resp = client.patch(f"{URL}/guest", json={"name": "GUEST"}, headers=admin_headers)
    assert resp.status_code == 200 and resp.json()["data"]["name"] == "GUEST"


def test_colour_and_classification_change_alone(client, admin_headers):
    client.patch(f"{URL}/guest", json={"colour": "red"}, headers=admin_headers)
    resp = client.patch(f"{URL}/guest", json={"classification": "Public"}, headers=admin_headers)
    assert resp.json()["data"] == {
        "key": "guest", "name": "Guest", "colour": "red", "classification": "Public", "sort": 1,
    }


@pytest.mark.parametrize(
    ("key", "place", "order"),
    [
        ("lab", 0, ["lab", "corporate", "guest"]),
        ("corporate", 1, ["guest", "corporate", "lab"]),
        ("corporate", 99, ["guest", "lab", "corporate"]),
    ],
)
def test_a_network_moves_to_its_new_place(client, admin_headers, key, place, order):
    resp = client.patch(f"{URL}/{key}", json={"sort": place}, headers=admin_headers)
    assert resp.status_code == 200
    rows = _networks(client, admin_headers)
    assert [n["key"] for n in rows] == order
    assert [n["sort"] for n in rows] == [0, 1, 2]


def test_places_out_of_range_are_refused(client, admin_headers):
    for place in (-1, None, 1001, 2**63, 10**30):
        resp = client.patch(f"{URL}/guest", json={"sort": place}, headers=admin_headers)
        assert resp.status_code == 422


def test_an_unknown_network_cannot_be_changed_or_deleted(client, admin_headers):
    assert client.patch(f"{URL}/nope", json={"name": "X"}, headers=admin_headers).status_code == 404
    assert client.delete(f"{URL}/nope", headers=admin_headers).status_code == 404


# ---------- deleting ----------


def test_deleting_one_in_use_says_what_uses_it(client, admin_headers):
    def refusal():
        resp = client.delete(f"{URL}/guest", headers=admin_headers)
        assert resp.status_code == 409
        return resp.json()["detail"]

    _add_template(client, admin_headers)
    assert refusal() == "Used by 1 template"
    for number in ("PC-1", "PC-2", "PC-3"):
        _add_asset(client, admin_headers, number)
    assert refusal() == "Used by 3 assets and 1 template"
    template = client.get("/api/inventory/templates", headers=admin_headers).json()["data"][0]
    client.delete(f"/api/inventory/templates/{template['id']}", headers=admin_headers)
    assert refusal() == "Used by 3 assets"
    assert "guest" in [n["key"] for n in _networks(client, admin_headers)]


# ---------- who may ----------


def _writes(client, headers):
    return [
        client.post(URL, json={"name": "New", "colour": "green"}, headers=headers),
        client.patch(f"{URL}/guest", json={"name": "New"}, headers=headers),
        client.delete(f"{URL}/guest", headers=headers),
    ]


def test_only_administrators_change_the_lists(client, engineer_headers, manager_headers):
    for headers in (engineer_headers, manager_headers):
        assert [r.status_code for r in _writes(client, headers)] == [403, 403, 403]


def test_view_as_cannot_change_the_lists(client, db_session, admin_headers):
    other = make_user(db_session, "second@example.com", role=Role.admin)
    session = client.post(f"/api/access/view-as/{other.id}", headers=admin_headers).json()["data"]
    headers = {"Authorization": f"Bearer {session['access_token']}"}
    assert _networks(client, headers)
    for resp in _writes(client, headers):
        assert (resp.status_code, resp.json()["detail"]) == (403, "You can't change anything while viewing as someone else.")


def test_changes_are_in_the_history(client, admin_headers, db_session):
    _add(client, admin_headers, "Factory", "red")
    client.patch(f"{URL}/factory", json={"name": "Plant"}, headers=admin_headers)
    client.patch(f"{URL}/factory", json={"name": "Plant"}, headers=admin_headers)  # changes nothing
    client.delete(f"{URL}/factory", headers=admin_headers)

    rows = client.get("/api/access/history?kind=org", headers=admin_headers).json()["data"]
    assert [r["action"] for r in rows] == [
        "org_delete_network", "org_update_network", "org_create_network",
    ]
    deleted, renamed, created = (r["detail"] for r in rows)
    assert created["before"] is None and created["after"]["key"] == "factory"
    assert (renamed["before"]["name"], renamed["after"]["name"]) == ("Factory", "Plant")
    assert deleted["before"]["name"] == "Plant" and deleted["after"] is None
    logged = db_session.query(AuditLog).filter(AuditLog.entity_type == "network").all()
    assert all(json.loads(row.detail) for row in logged) and len(logged) == 3


# ---------- assets and templates ----------


def test_an_unknown_network_is_refused(client, admin_headers):
    asset = _add_asset(client, admin_headers)
    template = _add_template(client, admin_headers)
    resp = client.post(
        "/api/inventory/assets", json=_asset_body(client, admin_headers, "PC-2", "nope"),
        headers=admin_headers,
    )
    assert (resp.status_code, resp.json()["detail"]) == (422, "Unknown network")
    resp = client.patch(
        f"/api/inventory/assets/{asset['id']}", json={"network": "nope"}, headers=admin_headers
    )
    assert resp.status_code == 422
    body = {"name": "Other", "network": "nope", "asset_type": "laptop"}
    assert client.post(
        "/api/inventory/templates", json=body, headers=admin_headers
    ).status_code == 422
    assert client.put(
        f"/api/inventory/templates/{template['id']}", json=body, headers=admin_headers
    ).status_code == 422


def test_records_with_an_unknown_network_can_be_saved_unchanged(client, admin_headers, db_session):
    asset = _add_asset(client, admin_headers)
    template = _add_template(client, admin_headers)
    db_session.query(Asset).update({"network": "old-lab"})
    db_session.query(AssetTemplate).update({"network": "old-lab"})
    db_session.commit()

    for body in ({"model": "X1"}, {"model": "X2", "network": "old-lab"}):
        resp = client.patch(
            f"/api/inventory/assets/{asset['id']}", json=body, headers=admin_headers
        )
        assert resp.status_code == 200, resp.text
        assert resp.json()["data"]["network"] == "old-lab"
    resp = client.put(
        f"/api/inventory/templates/{template['id']}",
        json={"name": "Renamed", "network": "old-lab", "asset_type": "laptop"},
        headers=admin_headers,
    )
    assert resp.status_code == 200 and resp.json()["data"]["network"] == "old-lab"

    # new assets are a new use of the network
    store = client.get("/api/inventory/warehouses", headers=admin_headers).json()["data"][0]["id"]
    resp = client.post(
        f"/api/inventory/assets/from-template/{template['id']}",
        json={"warehouse_id": store, "inventory_numbers": ["PC-8", "PC-9"]}, headers=admin_headers,
    )
    assert (resp.status_code, resp.json()["detail"]) == (422, "Unknown network")
    assert len(client.get("/api/inventory/assets", headers=admin_headers).json()["data"]) == 1
