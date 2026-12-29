"""Regressions for past defects."""

import pytest

from app import clock
from tests.conftest import auth_headers

pytestmark = pytest.mark.usefixtures("_warehouses")


def _task(client, headers, **over):
    body = {"title": "T", "tags": ["alpha", "beta"], **over}
    r = client.post("/api/tasks", json=body, headers=headers)
    assert r.status_code == 201, r.text
    return r.json()["data"]


def test_patch_overlapping_tags_no_500(client, db_session, engineer_headers):
    task = _task(client, engineer_headers)
    # keep 'alpha', drop 'beta', add 'gamma' — overlap used to hit UNIQUE 500
    r = client.patch(
        f"/api/tasks/{task['id']}", json={"tags": ["alpha", "gamma"]}, headers=engineer_headers
    )
    assert r.status_code == 200, r.text
    assert set(r.json()["data"]["tags"]) == {"alpha", "gamma"}


def test_patch_overlapping_collaborators_no_500(client, db_session, engineer_headers):
    from tests.conftest import make_user

    omar = make_user(db_session, "omar@example.com")
    ken = make_user(db_session, "ken@example.com")
    task = _task(client, engineer_headers, collaborator_ids=[omar.id])
    r = client.patch(
        f"/api/tasks/{task['id']}",
        json={"collaborator_ids": [omar.id, ken.id]},
        headers=engineer_headers,
    )
    assert r.status_code == 200, r.text
    assert {c["email"] for c in r.json()["data"]["collaborators"]} == {
        "omar@example.com",
        "ken@example.com",
    }


def test_patch_explicit_null_on_nonnullable_rejected(client, db_session, engineer_headers):
    task = _task(client, engineer_headers)
    r = client.patch(f"/api/tasks/{task['id']}", json={"description": None}, headers=engineer_headers)
    assert r.status_code == 422


def test_delete_task_referenced_by_huddle_item(client, db_session, admin_headers, engineer_headers):
    task = _task(client, engineer_headers)
    h = client.post("/api/huddles", json={"title": "H"}, headers=admin_headers).json()["data"]
    client.post(f"/api/huddles/{h['id']}/items", json={"task_id": task["id"]}, headers=admin_headers)
    # deleting the task must not 500 — FK is ON DELETE SET NULL
    r = client.delete(f"/api/tasks/{task['id']}", headers=engineer_headers)
    assert r.status_code == 200
    got = client.get(f"/api/huddles/{h['id']}", headers=admin_headers).json()["data"]
    assert got["items"][0]["task_id"] is None


def _asset(client, headers, inv="LT-1", **over):
    wid = client.get("/api/inventory/warehouses", headers=headers).json()["data"][0]["id"]
    body = {"inventory_number": inv, "network": "corporate", "warehouse_id": wid, **over}
    r = client.post("/api/inventory/assets", json=body, headers=headers)
    assert r.status_code == 201, r.text
    return r.json()["data"]


def test_delete_asset_with_returned_loan_blocked(client, db_session, manager_headers):
    asset = _asset(client, manager_headers, inv="USB-1", is_storage_device=True)
    loan = client.post(
        "/api/inventory/loans", json={"asset_id": asset["id"], "borrower": "X"}, headers=manager_headers
    ).json()["data"]
    client.post(f"/api/inventory/loans/{loan['id']}/return", headers=manager_headers)
    # returned loan still blocks delete (would orphan the loan row otherwise)
    r = client.delete(f"/api/inventory/assets/{asset['id']}", headers=manager_headers)
    assert r.status_code == 409
    # and the loans list still works
    assert client.get("/api/inventory/loans", headers=manager_headers).status_code == 200


def test_engineer_cannot_change_stage(client, db_session, manager_headers, engineer_headers):
    asset = _asset(client, manager_headers)
    r = client.post(
        f"/api/inventory/assets/{asset['id']}/stage", json={"stage": "imaging"}, headers=engineer_headers
    )
    assert r.status_code == 403


def test_assistant_can_change_stage(client, db_session, manager_headers, assistant_headers):
    asset = _asset(client, manager_headers)
    r = client.post(
        f"/api/inventory/assets/{asset['id']}/stage", json={"stage": "imaging"}, headers=assistant_headers
    )
    assert r.status_code == 200


def test_assistant_can_create_task(client, db_session, assistant_headers):
    # Assistants hold tasks: edit (Assistant profile), so they may now create tasks.
    r = client.post("/api/tasks", json={"title": "Restock the lab"}, headers=assistant_headers)
    assert r.status_code == 201


def test_template_rename_conflict(client, db_session, manager_headers):
    a = client.post(
        "/api/inventory/templates",
        json={"name": "A", "network": "corporate", "asset_type": "desktop"},
        headers=manager_headers,
    ).json()["data"]
    client.post(
        "/api/inventory/templates",
        json={"name": "B", "network": "corporate", "asset_type": "desktop"},
        headers=manager_headers,
    )
    r = client.put(
        f"/api/inventory/templates/{a['id']}",
        json={"name": "B", "network": "corporate", "asset_type": "desktop"},
        headers=manager_headers,
    )
    assert r.status_code == 409


def test_update_asset_strips_inventory_number(client, db_session, manager_headers):
    _asset(client, manager_headers, inv="AA-1")
    other = _asset(client, manager_headers, inv="AA-2")
    r = client.patch(
        f"/api/inventory/assets/{other['id']}", json={"inventory_number": "  AA-1 "}, headers=manager_headers
    )
    assert r.status_code == 409  # stripped ' AA-1 ' collides with existing AA-1


def test_batch_blank_only_rejected(client, db_session, manager_headers):
    wid = client.get("/api/inventory/warehouses", headers=manager_headers).json()["data"][0]["id"]
    tpl = client.post(
        "/api/inventory/templates",
        json={"name": "Tpl", "network": "corporate", "asset_type": "desktop"},
        headers=manager_headers,
    ).json()["data"]
    r = client.post(
        f"/api/inventory/assets/from-template/{tpl['id']}",
        json={"warehouse_id": wid, "inventory_numbers": ["   ", ""]},
        headers=manager_headers,
    )
    assert r.status_code in (400, 422)


def test_auto_agenda_positions_distinct(client, db_session, admin_headers, engineer_headers):
    from datetime import timedelta

    y = (clock.today() - timedelta(days=1)).isoformat()
    for i in range(3):
        _task(client, engineer_headers, title=f"Overdue {i}", end_date=y, tags=[])
    h = client.post("/api/huddles", json={"title": "H"}, headers=admin_headers).json()["data"]
    r = client.post(f"/api/huddles/{h['id']}/agenda/auto", headers=admin_headers)
    positions = [i["position"] for i in r.json()["data"]["items"]]
    assert len(positions) == len(set(positions)), f"duplicate positions: {positions}"


def test_password_over_72_bytes_rejected(client):
    r = client.post(
        "/api/auth/register",
        json={"email": "x@example.com", "password": "a" * 73, "full_name": "X"},
    )
    assert r.status_code == 422


def test_comment_length_capped(client, db_session, engineer_headers):
    task = _task(client, engineer_headers)
    r = client.post(
        f"/api/tasks/{task['id']}/comments", json={"body": "z" * 10_001}, headers=engineer_headers
    )
    assert r.status_code == 422


def test_timestamps_serialize_with_utc_offset(client, db_session, engineer_headers):
    task = _task(client, engineer_headers)
    assert task["created_at"].endswith("+00:00")
