import pytest

from app.routes.inventory import ALLOWED_TRANSITIONS
from app.models import Stage

pytestmark = pytest.mark.usefixtures("_warehouses")


def _warehouse_id(client, headers):
    rows = client.get("/api/inventory/warehouses", headers=headers).json()["data"]
    return rows[0]["id"]


def _create_asset(client, headers, inv="LT-00123", network="corporate", **overrides):
    wid = overrides.pop("warehouse_id", None) or _warehouse_id(client, headers)
    body = {
        "inventory_number": inv,
        "serial_number": "SN-EXAMPLE-1",
        "asset_type": "desktop",
        "model": "Dell Pro Max",
        "os": "Windows 11",
        "network": network,
        "warehouse_id": wid,
        **overrides,
    }
    resp = client.post("/api/inventory/assets", json=body, headers=headers)
    assert resp.status_code == 201, resp.text
    return resp.json()["data"]


def test_warehouses_listed(client, engineer_headers):
    rows = client.get("/api/inventory/warehouses", headers=engineer_headers).json()["data"]
    names = {w["name"] for w in rows}
    assert "North Store" in names and "South Annex" in names


def test_engineer_cannot_create_asset(client, engineer_headers):
    wid = _warehouse_id(client, engineer_headers)
    resp = client.post(
        "/api/inventory/assets",
        json={"inventory_number": "X-1", "network": "lab", "warehouse_id": wid},
        headers=engineer_headers,
    )
    assert resp.status_code == 403


def test_asset_crud_and_duplicate(client, manager_headers):
    asset = _create_asset(client, manager_headers)
    assert asset["stage"] == "new"
    resp = client.post(
        "/api/inventory/assets",
        json={
            "inventory_number": "LT-00123",
            "network": "corporate",
            "warehouse_id": asset["warehouse"]["id"],
        },
        headers=manager_headers,
    )
    assert resp.status_code == 409


def test_stage_machine_sequential(client, manager_headers):
    asset = _create_asset(client, manager_headers)
    aid = asset["id"]

    # invalid jump new -> deployed
    resp = client.post(
        f"/api/inventory/assets/{aid}/stage", json={"stage": "deployed"}, headers=manager_headers
    )
    assert resp.status_code == 400

    for stage in ("imaging", "ready", "deployed", "repair", "ready"):
        resp = client.post(
            f"/api/inventory/assets/{aid}/stage", json={"stage": stage}, headers=manager_headers
        )
        assert resp.status_code == 200, f"{stage}: {resp.text}"
    assert resp.json()["data"]["stage"] == "ready"


def test_stage_override_manager_only(client, db_session, manager_headers, engineer_headers):
    asset = _create_asset(client, manager_headers)
    aid = asset["id"]

    resp = client.post(
        f"/api/inventory/assets/{aid}/stage",
        json={"stage": "written_off", "override": True},
        headers=engineer_headers,
    )
    assert resp.status_code == 403

    resp = client.post(
        f"/api/inventory/assets/{aid}/stage",
        json={"stage": "written_off", "override": True},
        headers=manager_headers,
    )
    assert resp.status_code == 200
    assert resp.json()["data"]["stage"] == "written_off"

    # written_off is terminal without override
    resp = client.post(
        f"/api/inventory/assets/{aid}/stage", json={"stage": "new"}, headers=manager_headers
    )
    assert resp.status_code == 400


def test_transition_map_is_closed():
    for stage in Stage:
        assert stage in ALLOWED_TRANSITIONS
        for target in ALLOWED_TRANSITIONS[stage]:
            assert isinstance(target, Stage)


def test_template_batch_create(client, manager_headers):
    wid = _warehouse_id(client, manager_headers)
    tpl = client.post(
        "/api/inventory/templates",
        json={
            "name": "Dell Pro Max — Win11 — Corporate",
            "network": "corporate",
            "asset_type": "desktop",
            "model": "Dell Pro Max",
            "os": "Windows 11",
        },
        headers=manager_headers,
    ).json()["data"]

    resp = client.post(
        f"/api/inventory/assets/from-template/{tpl['id']}",
        json={"warehouse_id": wid, "inventory_numbers": ["LT-1001", "LT-1002", "LT-1003"]},
        headers=manager_headers,
    )
    assert resp.status_code == 201
    created = resp.json()["data"]
    assert len(created) == 3
    assert all(a["model"] == "Dell Pro Max" for a in created)

    # duplicate within batch
    resp = client.post(
        f"/api/inventory/assets/from-template/{tpl['id']}",
        json={"warehouse_id": wid, "inventory_numbers": ["LT-2001", "LT-2001"]},
        headers=manager_headers,
    )
    assert resp.status_code == 400

    # collision with existing
    resp = client.post(
        f"/api/inventory/assets/from-template/{tpl['id']}",
        json={"warehouse_id": wid, "inventory_numbers": ["LT-1001"]},
        headers=manager_headers,
    )
    assert resp.status_code == 409

    # template in use cannot be deleted
    resp = client.delete(f"/api/inventory/templates/{tpl['id']}", headers=manager_headers)
    assert resp.status_code == 409


def test_asset_filters(client, manager_headers):
    _create_asset(client, manager_headers, inv="LT-1", network="corporate")
    _create_asset(client, manager_headers, inv="PC-1", network="lab")
    rows = client.get("/api/inventory/assets?network=lab", headers=manager_headers).json()["data"]
    assert [a["inventory_number"] for a in rows] == ["PC-1"]
    rows = client.get("/api/inventory/assets?q=LT", headers=manager_headers).json()["data"]
    assert [a["inventory_number"] for a in rows] == ["LT-1"]


def test_storage_loan_lifecycle(client, manager_headers):
    asset = _create_asset(client, manager_headers, inv="USB-01", is_storage_device=True)

    resp = client.post(
        "/api/inventory/loans",
        json={"asset_id": asset["id"], "borrower": "Clara (Finance)", "due_back": "2026-07-20"},
        headers=manager_headers,
    )
    assert resp.status_code == 201
    loan = resp.json()["data"]

    # second loan on the same device is refused
    resp = client.post(
        "/api/inventory/loans",
        json={"asset_id": asset["id"], "borrower": "Someone Else"},
        headers=manager_headers,
    )
    assert resp.status_code == 409
    assert resp.json()["detail"] == "Storage device already on loan"

    # cannot delete asset with open loan
    resp = client.delete(f"/api/inventory/assets/{asset['id']}", headers=manager_headers)
    assert resp.status_code == 409

    resp = client.post(f"/api/inventory/loans/{loan['id']}/return", headers=manager_headers)
    assert resp.status_code == 200
    assert resp.json()["data"]["returned_at"] is not None

    # double return blocked
    resp = client.post(f"/api/inventory/loans/{loan['id']}/return", headers=manager_headers)
    assert resp.status_code == 400


def test_a_loan_needs_a_storage_device(client, manager_headers):
    asset = _create_asset(client, manager_headers, inv="LT-NORM")
    resp = client.post(
        "/api/inventory/loans",
        json={"asset_id": asset["id"], "borrower": "X"},
        headers=manager_headers,
    )
    assert resp.status_code == 400
