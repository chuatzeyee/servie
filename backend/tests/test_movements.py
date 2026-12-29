import pytest

pytestmark = pytest.mark.usefixtures("_warehouses")


def _warehouse_id(client, headers):
    rows = client.get("/api/inventory/warehouses", headers=headers).json()["data"]
    return rows[0]["id"]


def _mk_asset(client, headers, num="LT-90001", **kw):
    body = {
        "inventory_number": num,
        "network": "corporate",
        "asset_type": "laptop",
        "model": "Dell 5450",
        "warehouse_id": kw.pop("warehouse_id", None) or _warehouse_id(client, headers),
        **kw,
    }
    resp = client.post("/api/inventory/assets", json=body, headers=headers)
    assert resp.status_code == 201, resp.text
    return resp.json()["data"]


class TestScanAndTags:
    def test_create_with_barcode_and_scan(self, client, manager_headers):
        _mk_asset(client, manager_headers, barcode="BC123456", rfid_tag="RF-77")
        for code in ("BC123456", "RF-77", "LT-90001"):
            resp = client.get(f"/api/inventory/scan/{code}", headers=manager_headers)
            assert resp.status_code == 200, code
            assert resp.json()["data"]["inventory_number"] == "LT-90001"

    def test_scan_miss_404(self, client, manager_headers):
        resp = client.get("/api/inventory/scan/NOPE-1", headers=manager_headers)
        assert resp.status_code == 404

    def test_scan_code_with_slash(self, client, manager_headers):
        _mk_asset(client, manager_headers, num="LT-90031", barcode="HQ/2026/001")
        resp = client.get("/api/inventory/scan/HQ%2F2026%2F001", headers=manager_headers)
        assert resp.status_code == 200
        assert resp.json()["data"]["inventory_number"] == "LT-90031"

    def test_scan_collision_prefers_barcode(self, client, manager_headers):
        a = _mk_asset(client, manager_headers, num="XN-1")
        b = _mk_asset(client, manager_headers, num="LT-90032", barcode="XN-1")
        resp = client.get("/api/inventory/scan/XN-1", headers=manager_headers)
        # barcode namespace wins over inventory_number
        assert resp.json()["data"]["id"] == b["id"]

    def test_duplicate_barcode_409(self, client, manager_headers):
        _mk_asset(client, manager_headers, num="LT-90033", barcode="DUP-1")
        resp = client.post(
            "/api/inventory/assets",
            headers=manager_headers,
            json={
                "inventory_number": "LT-90034",
                "network": "corporate",
                "warehouse_id": _warehouse_id(client, manager_headers),
                "barcode": "DUP-1",
            },
        )
        assert resp.status_code == 409
        assert "LT-90033" in str(resp.json())

    def test_duplicate_rfid_on_patch_409(self, client, manager_headers):
        _mk_asset(client, manager_headers, num="LT-90035", rfid_tag="RF-DUP")
        other = _mk_asset(client, manager_headers, num="LT-90036")
        resp = client.patch(
            f"/api/inventory/assets/{other['id']}",
            headers=manager_headers,
            json={"rfid_tag": "RF-DUP"},
        )
        assert resp.status_code == 409

    def test_patch_null_tags_clears(self, client, manager_headers):
        a = _mk_asset(client, manager_headers, num="LT-90037", barcode="BC-X")
        resp = client.patch(
            f"/api/inventory/assets/{a['id']}",
            headers=manager_headers,
            json={"barcode": None},
        )
        assert resp.status_code == 200
        assert resp.json()["data"]["barcode"] == ""

    def test_tags_trimmed_on_create(self, client, manager_headers):
        a = _mk_asset(client, manager_headers, num="LT-90038", barcode="  PAD-1  ")
        assert a["barcode"] == "PAD-1"
        resp = client.get("/api/inventory/scan/PAD-1", headers=manager_headers)
        assert resp.status_code == 200

    def test_search_by_barcode(self, client, manager_headers):
        _mk_asset(client, manager_headers, barcode="ZXQ998")
        resp = client.get(
            "/api/inventory/assets", headers=manager_headers, params={"q": "ZXQ998"}
        )
        assert len(resp.json()["data"]) == 1


class TestMovements:
    def test_lifecycle_records_movements(self, client, manager_headers):
        asset = _mk_asset(client, manager_headers)
        aid = asset["id"]
        # stage change
        client.post(
            f"/api/inventory/assets/{aid}/stage",
            headers=manager_headers,
            json={"stage": "imaging"},
        )
        # retag
        client.patch(
            f"/api/inventory/assets/{aid}",
            headers=manager_headers,
            json={"barcode": "BC-NEW", "assigned_to": "Clara"},
        )
        resp = client.get(f"/api/inventory/assets/{aid}/movements", headers=manager_headers)
        moves = resp.json()["data"]
        kinds = [m["kind"] for m in moves]
        assert "created" in kinds
        assert "stage" in kinds
        assert "tagged" in kinds
        assert "assigned" in kinds
        stage_move = next(m for m in moves if m["kind"] == "stage")
        assert stage_move["from_value"] == "new" and stage_move["to_value"] == "imaging"
        assert stage_move["actor"]["email"] == "manager@example.com"

    def test_loan_movements(self, client, manager_headers):
        asset = _mk_asset(client, manager_headers, num="LT-90002", is_storage_device=True)
        loan = client.post(
            "/api/inventory/loans",
            headers=manager_headers,
            json={"asset_id": asset["id"], "borrower": "Bob (Finance)"},
        ).json()["data"]
        client.post(f"/api/inventory/loans/{loan['id']}/return", headers=manager_headers)
        moves = client.get(
            f"/api/inventory/assets/{asset['id']}/movements", headers=manager_headers
        ).json()["data"]
        kinds = [m["kind"] for m in moves]
        assert "loan_out" in kinds and "loan_return" in kinds

    def test_movements_404_for_unknown_asset(self, client, manager_headers):
        resp = client.get("/api/inventory/assets/99999/movements", headers=manager_headers)
        assert resp.status_code == 404


class TestActivityFeed:
    def test_admin_sees_feed_with_labels(self, client, admin_headers, manager_headers):
        _mk_asset(client, manager_headers, num="LT-90003")
        resp = client.get("/api/activity", headers=admin_headers)
        assert resp.status_code == 200
        items = resp.json()["data"]
        assert items, "feed should not be empty"
        create = next(i for i in items if i["action"] == "create_asset")
        assert create["entity_label"] == "LT-90003"
        assert create["actor"]["email"] == "manager@example.com"

    def test_feed_admin_only(self, client, engineer_headers):
        resp = client.get("/api/activity", headers=engineer_headers)
        assert resp.status_code == 403

    def test_feed_survives_non_dict_detail(self, client, admin_headers, db_session):
        from app.models import AuditLog

        db_session.add(AuditLog(actor_id=None, action="weird", entity_type="task", detail='"str"'))
        db_session.add(AuditLog(actor_id=None, action="weird2", entity_type="task", detail="[1,2]"))
        db_session.commit()
        resp = client.get("/api/activity", headers=admin_headers)
        assert resp.status_code == 200

    def test_feed_pagination(self, client, admin_headers, manager_headers):
        for i in range(3):
            _mk_asset(client, manager_headers, num=f"LT-91{i:03}")
        first = client.get(
            "/api/activity", headers=admin_headers, params={"limit": 2}
        ).json()["data"]
        assert len(first) == 2
        older = client.get(
            "/api/activity",
            headers=admin_headers,
            params={"limit": 2, "before_id": first[-1]["id"]},
        ).json()["data"]
        assert older and all(i["id"] < first[-1]["id"] for i in older)
