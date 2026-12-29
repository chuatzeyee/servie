import pytest

from app.models import Asset, Stage
from app.routes.stocktake import match_asset

pytestmark = pytest.mark.usefixtures("_warehouses")


class FakeAsset:
    def __init__(self, inventory_number):
        self.inventory_number = inventory_number


def test_match_exact():
    assets = [FakeAsset("LT-00123"), FakeAsset("LT-00124")]
    match, cands = match_asset("LT-00123", assets)
    assert match.inventory_number == "LT-00123"


def test_match_normalized_case_space():
    assets = [FakeAsset("LT-00123")]
    match, _ = match_asset("lt 00123", assets)
    assert match is not None
    match, _ = match_asset("LT—00123".replace("—", "-"), assets)
    assert match is not None


def test_match_digits_only_voice_style():
    assets = [FakeAsset("LT-00123"), FakeAsset("PC-99887")]
    # assistant reads out just the digits
    match, _ = match_asset("0 0 1 2 3", assets)
    assert match is not None and match.inventory_number == "LT-00123"


def test_match_digits_suffix():
    assets = [FakeAsset("AB00002726")]
    match, _ = match_asset("2726", assets)
    assert match is not None


def test_ambiguous_returns_candidates():
    assets = [FakeAsset("LT-00123"), FakeAsset("PC-00123")]
    match, cands = match_asset("00123", assets)
    assert match is None
    assert len(cands) == 2


def test_no_match():
    match, cands = match_asset("99999", [FakeAsset("LT-00123")])
    assert match is None and cands == []


def test_short_digits_ignored():
    match, cands = match_asset("12", [FakeAsset("LT-12")])
    assert match is None  # <4 digits too risky for voice


# ---------- API flow ----------


def _setup_assets(client, manager_headers, count=3):
    wid = client.get("/api/inventory/warehouses", headers=manager_headers).json()["data"][0]["id"]
    ids = []
    for i in range(count):
        resp = client.post(
            "/api/inventory/assets",
            json={
                "inventory_number": f"LT-{1000 + i}",
                "network": "corporate",
                "warehouse_id": wid,
            },
            headers=manager_headers,
        )
        ids.append(resp.json()["data"]["id"])
    return wid, ids


def test_stocktake_full_flow(client, manager_headers, assistant_headers):
    wid, _ = _setup_assets(client, manager_headers, count=3)

    resp = client.post(
        "/api/stocktake/sessions",
        json={"warehouse_id": wid, "quarter": "2026-Q3"},
        headers=assistant_headers,
    )
    assert resp.status_code == 201, resp.text
    sid = resp.json()["data"]["id"]

    # duplicate open session blocked
    resp = client.post(
        "/api/stocktake/sessions",
        json={"warehouse_id": wid, "quarter": "2026-Q3"},
        headers=assistant_headers,
    )
    assert resp.status_code == 409

    # voice sight: digits only
    resp = client.post(
        f"/api/stocktake/sessions/{sid}/sight",
        json={"heard": "one thousand 1000".split()[-1], "method": "voice"},
        headers=assistant_headers,
    )
    data = resp.json()["data"]
    assert data["matched"] is True
    assert data["asset"]["inventory_number"] == "LT-1000"

    # duplicate sight reported, not duplicated
    resp = client.post(
        f"/api/stocktake/sessions/{sid}/sight",
        json={"heard": "LT-1000", "method": "manual"},
        headers=assistant_headers,
    )
    assert resp.json()["data"]["already_sighted"] is True

    # unknown number
    resp = client.post(
        f"/api/stocktake/sessions/{sid}/sight",
        json={"heard": "ZZ-77777", "method": "voice"},
        headers=assistant_headers,
    )
    assert resp.json()["data"]["matched"] is False

    variance = client.get(
        f"/api/stocktake/sessions/{sid}/variance", headers=assistant_headers
    ).json()["data"]
    assert variance["total_expected"] == 3
    assert variance["total_sighted"] == 1
    assert len(variance["missing"]) == 2

    resp = client.post(f"/api/stocktake/sessions/{sid}/close", headers=assistant_headers)
    assert resp.status_code == 200

    # sighting after close blocked
    resp = client.post(
        f"/api/stocktake/sessions/{sid}/sight",
        json={"heard": "LT-1001"},
        headers=assistant_headers,
    )
    assert resp.status_code == 400


def test_engineer_cannot_run_stocktake(client, manager_headers, engineer_headers):
    wid, _ = _setup_assets(client, manager_headers, count=1)
    resp = client.post(
        "/api/stocktake/sessions",
        json={"warehouse_id": wid, "quarter": "2026-Q3"},
        headers=engineer_headers,
    )
    assert resp.status_code == 403


def test_bad_quarter_format_rejected(client, manager_headers):
    wid, _ = _setup_assets(client, manager_headers, count=1)
    resp = client.post(
        "/api/stocktake/sessions",
        json={"warehouse_id": wid, "quarter": "Q3-2026"},
        headers=manager_headers,
    )
    assert resp.status_code == 422
