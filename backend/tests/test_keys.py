"""Tests for the warehouse key management module."""

import pytest

pytestmark = pytest.mark.usefixtures("_warehouses")


def _wh(client, headers):
    return client.get("/api/inventory/warehouses", headers=headers).json()["data"][0]["id"]


def test_key_crud(client, db_session, manager_headers):
    wid = _wh(client, manager_headers)
    r = client.post(
        "/api/keys",
        json={"warehouse_id": wid, "label": "Block B 2-10 main door", "code": "K-0042", "copies": 2},
        headers=manager_headers,
    )
    assert r.status_code == 201, r.text
    key = r.json()["data"]
    assert key["copies"] == 2
    assert key["warehouse"]["id"] == wid

    r = client.put(
        f"/api/keys/{key['id']}",
        json={"warehouse_id": wid, "label": "Block B 2-10 main door", "code": "K-0042", "copies": 3},
        headers=manager_headers,
    )
    assert r.json()["data"]["copies"] == 3


def test_engineer_cannot_create_key(client, db_session, manager_headers, engineer_headers):
    wid = _wh(client, manager_headers)
    r = client.post(
        "/api/keys",
        json={"warehouse_id": wid, "label": "K", "copies": 1},
        headers=engineer_headers,
    )
    assert r.status_code == 403


def test_key_issue_and_return(client, db_session, manager_headers):
    wid = _wh(client, manager_headers)
    key = client.post(
        "/api/keys",
        json={"warehouse_id": wid, "label": "Annex store", "copies": 1},
        headers=manager_headers,
    ).json()["data"]

    r = client.post(
        f"/api/keys/{key['id']}/issue",
        json={"holder": "Hugo", "due_back": "2026-07-20"},
        headers=manager_headers,
    )
    assert r.status_code == 201
    issued = r.json()["data"]
    assert len(issued["open_issues"]) == 1
    assert issued["open_issues"][0]["holder"] == "Hugo"

    # only 1 copy: second issue blocked
    r = client.post(
        f"/api/keys/{key['id']}/issue", json={"holder": "Someone"}, headers=manager_headers
    )
    assert r.status_code == 409

    # cannot delete while issued
    assert client.delete(f"/api/keys/{key['id']}", headers=manager_headers).status_code == 409

    issue_id = issued["open_issues"][0]["id"]
    r = client.post(f"/api/keys/issues/{issue_id}/return", headers=manager_headers)
    assert r.status_code == 200
    assert r.json()["data"]["open_issues"] == []

    # double return blocked
    assert client.post(f"/api/keys/issues/{issue_id}/return", headers=manager_headers).status_code == 400
    # now deletable
    assert client.delete(f"/api/keys/{key['id']}", headers=manager_headers).status_code == 200


def test_key_copies_allow_multiple_issues(client, db_session, manager_headers):
    wid = _wh(client, manager_headers)
    key = client.post(
        "/api/keys",
        json={"warehouse_id": wid, "label": "Block A workshop", "copies": 2},
        headers=manager_headers,
    ).json()["data"]
    assert client.post(f"/api/keys/{key['id']}/issue", json={"holder": "A"}, headers=manager_headers).status_code == 201
    assert client.post(f"/api/keys/{key['id']}/issue", json={"holder": "B"}, headers=manager_headers).status_code == 201
    # third exceeds 2 copies
    assert client.post(f"/api/keys/{key['id']}/issue", json={"holder": "C"}, headers=manager_headers).status_code == 409


def test_list_keys_filter_by_warehouse(client, db_session, manager_headers):
    whs = client.get("/api/inventory/warehouses", headers=manager_headers).json()["data"]
    client.post("/api/keys", json={"warehouse_id": whs[0]["id"], "label": "A", "copies": 1}, headers=manager_headers)
    client.post("/api/keys", json={"warehouse_id": whs[1]["id"], "label": "B", "copies": 1}, headers=manager_headers)
    only = client.get(f"/api/keys?warehouse_id={whs[0]['id']}", headers=manager_headers).json()["data"]
    assert len(only) == 1
    assert only[0]["label"] == "A"
