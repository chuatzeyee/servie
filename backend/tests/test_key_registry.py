from datetime import timedelta

import pytest

import app.webhook as webhook_mod
from app import clock

pytestmark = pytest.mark.usefixtures("_warehouses")


def _mk_key(client, headers, **kw):
    body = {"label": "Test Key", "warehouse_id": None, **kw}
    return client.post("/api/keys", json=body, headers=headers)


def _mk_registry_key(db_session, no, label, site=""):
    from app.models import WarehouseKey

    key = WarehouseKey(registry_no=no, warehouse_id=None, label=label, site=site)
    db_session.add(key)
    db_session.commit()
    return key


class TestRegistry:
    def test_seeded_registry_present(self, client, db_session, engineer_headers):
        # The starter pack seeds no registry entries; this creates its own
        # invented ones rather than relying on an organisation's own set.
        _mk_registry_key(db_session, 1, "Site Reception")
        rows = client.get("/api/keys", headers=engineer_headers).json()["data"]
        nos = [k["registry_no"] for k in rows if k["registry_no"]]
        assert 1 in nos
        first = next(k for k in rows if k["registry_no"] == 1)
        assert first["label"] == "Site Reception"
        assert first["warehouse"] is None

    def test_registry_sorted_first(self, client, db_session, manager_headers, engineer_headers):
        # Out of order, plus one unnumbered key, so the sort actually has
        # something to do rather than trivially passing on an empty list.
        # Labels deliberately out of alphabetical order relative to registry_no,
        # so sorting by label alone (a plausible regression) would not
        # coincidentally produce the right order.
        _mk_registry_key(db_session, 30, "Mike Door")
        _mk_registry_key(db_session, 10, "Zeta Door")
        _mk_registry_key(db_session, 20, "Alpha Door")
        _mk_key(client, manager_headers, label="Echo Key")
        rows = client.get("/api/keys", headers=engineer_headers).json()["data"]
        nos = [k["registry_no"] for k in rows]
        numbered = [n for n in nos if n is not None]
        assert numbered == [10, 20, 30]
        assert nos == [10, 20, 30, None]

    def test_create_sitewide_key_with_registry_no(self, client, manager_headers):
        resp = _mk_key(client, manager_headers, registry_no=99)
        assert resp.status_code == 201, resp.text
        data = resp.json()["data"]
        assert data["registry_no"] == 99 and data["warehouse"] is None

    def test_duplicate_registry_no_409(self, client, manager_headers):
        assert _mk_key(client, manager_headers, registry_no=50).status_code == 201
        resp = _mk_key(client, manager_headers, registry_no=50, label="Other")
        assert resp.status_code == 409
        assert "50" in str(resp.json())

    def test_update_to_taken_registry_no_409(self, client, manager_headers):
        _mk_key(client, manager_headers, registry_no=61)
        k2 = _mk_key(client, manager_headers, registry_no=62).json()["data"]
        resp = client.put(
            f"/api/keys/{k2['id']}",
            headers=manager_headers,
            json={"label": "Test Key", "registry_no": 61, "warehouse_id": None},
        )
        assert resp.status_code == 409

    def test_warehouse_key_still_works(self, client, manager_headers):
        wid = client.get("/api/inventory/warehouses", headers=manager_headers).json()["data"][0]["id"]
        resp = _mk_key(client, manager_headers, warehouse_id=wid)
        assert resp.status_code == 201
        assert resp.json()["data"]["warehouse"]["id"] == wid


class TestSitesAndPasswords:
    def test_key_site_validated(self, client, manager_headers):
        ok_resp = _mk_key(client, manager_headers, site="Main office", registry_no=80)
        assert ok_resp.status_code == 201
        assert ok_resp.json()["data"]["site"] == "Main office"
        bad = _mk_key(client, manager_headers, site="MARS", registry_no=81)
        assert bad.status_code == 422

    def test_seeded_keys_have_sites(self, client, db_session, engineer_headers):
        _mk_registry_key(db_session, 1, "Site Reception", site="Main office")
        rows = client.get("/api/keys", headers=engineer_headers).json()["data"]
        k1 = next(k for k in rows if k["registry_no"] == 1)
        assert k1["site"] == "Main office"

    def test_admin_resets_password_and_user_logs_in(self, client, admin_headers, engineer_headers):
        users = client.get("/api/users", headers=admin_headers).json()["data"]
        eng = next(u for u in users if u["email"] == "eng@example.com")
        resp = client.post(f"/api/users/{eng['id']}/reset-password", headers=admin_headers)
        assert resp.status_code == 200
        temp = resp.json()["data"]["temp_password"]
        assert temp.startswith("temp-")
        login = client.post(
            "/api/auth/login", json={"email": "eng@example.com", "password": temp}
        )
        assert login.status_code == 200

    def test_reset_password_admin_only(self, client, manager_headers, engineer_headers):
        users = client.get("/api/users", headers=manager_headers).json()["data"]
        target = users[0]
        resp = client.post(f"/api/users/{target['id']}/reset-password", headers=manager_headers)
        assert resp.status_code == 403

    def test_change_own_password(self, client, engineer_headers):
        resp = client.post(
            "/api/users/me/change-password",
            headers=engineer_headers,
            json={"current_password": "correct-horse-battery", "new_password": "a-new-secret-12"},
        )
        assert resp.status_code == 200
        relogin = client.post(
            "/api/auth/login", json={"email": "eng@example.com", "password": "a-new-secret-12"}
        )
        assert relogin.status_code == 200

    def test_admin_edits_user_name_and_title(self, client, admin_headers, engineer_headers):
        users = client.get("/api/users", headers=admin_headers).json()["data"]
        eng = next(u for u in users if u["email"] == "eng@example.com")
        resp = client.patch(
            f"/api/users/{eng['id']}",
            headers=admin_headers,
            json={"full_name": "Eng Renamed", "title": "Senior Engineer"},
        )
        assert resp.status_code == 200
        data = resp.json()["data"]
        assert data["full_name"] == "Eng Renamed"
        assert data["title"] == "Senior Engineer"

    def test_user_patch_admin_only(self, client, engineer_headers, manager_headers):
        users = client.get("/api/users", headers=manager_headers).json()["data"]
        resp = client.patch(
            f"/api/users/{users[0]['id']}",
            headers=manager_headers,
            json={"full_name": "Nope"},
        )
        assert resp.status_code == 403

    def test_change_password_wrong_current_403(self, client, engineer_headers):
        resp = client.post(
            "/api/users/me/change-password",
            headers=engineer_headers,
            json={"current_password": "wrong", "new_password": "a-new-secret-12"},
        )
        assert resp.status_code == 403


class TestWebhook:
    def _capture(self, monkeypatch):
        sent = []
        monkeypatch.setattr(webhook_mod, "post_event", lambda *a, **k: sent.append(a))
        import app.routes.keys as keys_mod
        import app.routes.inventory as inv_mod
        import app.automations as auto_mod

        monkeypatch.setattr(keys_mod, "post_event", lambda *a, **k: sent.append(a))
        monkeypatch.setattr(inv_mod, "post_event", lambda *a, **k: sent.append(a))
        monkeypatch.setattr(auto_mod, "post_event", lambda *a, **k: sent.append(a))
        return sent

    def test_key_issue_and_return_post_events(self, client, manager_headers, monkeypatch):
        sent = self._capture(monkeypatch)
        key = _mk_key(client, manager_headers, registry_no=70).json()["data"]
        client.post(
            f"/api/keys/{key['id']}/issue",
            headers=manager_headers,
            json={"holder": "Hugo"},
        )
        issue_id = client.get("/api/keys", headers=manager_headers).json()["data"]
        issue_id = next(k for k in issue_id if k["id"] == key["id"])["open_issues"][0]["id"]
        client.post(f"/api/keys/issues/{issue_id}/return", headers=manager_headers)
        events = [s[0] for s in sent]
        assert "key_issued" in events and "key_returned" in events
        issued_text = next(s[1] for s in sent if s[0] == "key_issued")
        assert "Key #70" in issued_text and "Hugo" in issued_text

    def test_overdue_key_sweep_posts_once_per_day(self, client, manager_headers, monkeypatch):
        sent = self._capture(monkeypatch)
        key = _mk_key(client, manager_headers, registry_no=71).json()["data"]
        overdue = (clock.today() - timedelta(days=3)).isoformat()
        client.post(
            f"/api/keys/{key['id']}/issue",
            headers=manager_headers,
            json={"holder": "Bob", "due_back": overdue},
        )
        client.post("/api/notifications/sweep", headers=manager_headers)
        client.post("/api/notifications/sweep", headers=manager_headers)
        overdue_events = [s for s in sent if s[0] == "key_overdue"]
        assert len(overdue_events) == 1
        assert "3 days overdue" in overdue_events[0][1]

    def test_webhook_disabled_without_url(self, monkeypatch):
        # post_event with no URL must be a silent no-op (no thread, no error)
        from app.config import get_settings

        assert get_settings().webhook_url == ""
        webhook_mod.post_event("test", "hello")  # should not raise

    def test_storage_loan_posts_events(self, client, manager_headers, monkeypatch):
        sent = self._capture(monkeypatch)
        wid = client.get("/api/inventory/warehouses", headers=manager_headers).json()["data"][0]["id"]
        asset = client.post(
            "/api/inventory/assets",
            headers=manager_headers,
            json={"inventory_number": "USB-700", "network": "lab",
                  "asset_type": "storage", "warehouse_id": wid, "is_storage_device": True},
        ).json()["data"]
        loan = client.post(
            "/api/inventory/loans",
            headers=manager_headers,
            json={"asset_id": asset["id"], "borrower": "Clara"},
        ).json()["data"]
        client.post(f"/api/inventory/loans/{loan['id']}/return", headers=manager_headers)
        events = [s[0] for s in sent]
        assert "storage_loan_out" in events and "storage_loan_return" in events
