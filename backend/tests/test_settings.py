"""Admin-editable app settings: GET/PATCH /api/settings (app.app_settings, app.routes.settings).

Defaults equal today's config until a key is overridden; overriding a key must actually
change register/login/approve/profile-delete/modules_off behaviour, never leak secrets,
and always be gated `admin: manage`.
"""
from datetime import datetime, timezone

from app import starter
from app.access import DEFAULT_JOINER
from app.app_settings import SETTINGS_KEYS
from app.models import AccessProfile, AppSetting
from app.security import decode_token
from tests.conftest import login


def test_settings_defaults_match_config(client, db_session, admin_headers):
    resp = client.get("/api/settings", headers=admin_headers)
    assert resp.status_code == 200, resp.text
    data = resp.json()["data"]
    assert data["email_domains"] == []
    assert data["approval_required"] is True
    assert data["session_hours"] == 12
    assert data["modules_off"] == []
    engineer_id = db_session.query(AccessProfile).filter_by(name=DEFAULT_JOINER).one().id
    assert data["default_profile_id"] == engineer_id


def test_settings_never_return_secrets(client, admin_headers):
    resp = client.get("/api/settings", headers=admin_headers)
    assert resp.status_code == 200, resp.text
    assert set(resp.json()["data"].keys()) == {*SETTINGS_KEYS, "logo_uploaded", "approval_optional"}


def test_get_and_patch_require_admin_manage(client, engineer_headers):
    assert client.get("/api/settings", headers=engineer_headers).status_code == 403
    resp = client.patch("/api/settings", json={"session_hours": 1}, headers=engineer_headers)
    assert resp.status_code == 403


def test_domain_setting_applies_to_register(client, admin_headers):
    resp = client.patch(
        "/api/settings", json={"email_domains": ["example.com"]}, headers=admin_headers
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["data"]["email_domains"] == ["example.com"]

    allowed = client.post(
        "/api/auth/register",
        json={"email": "new@example.com", "password": "long-enough-pass", "full_name": "New"},
    )
    assert allowed.status_code == 201, allowed.text

    blocked = client.post(
        "/api/auth/register",
        json={"email": "nope@example.org", "password": "long-enough-pass", "full_name": "Nope"},
    )
    assert blocked.status_code == 400
    assert "example.com" in blocked.json()["detail"]


def test_nobody_joins_without_approval_unless_the_pack_allows_it(client, db_session, admin_headers):
    """No address is ever checked, so an invented one with the right domain must not get in."""
    refused = client.patch(
        "/api/settings",
        json={"approval_required": False, "email_domains": ["example.com"]},
        headers=admin_headers,
    )
    assert refused.status_code == 422 and "approval" in refused.json()["detail"]

    # a database in which an older version saved it
    db_session.add_all([
        AppSetting(key="approval_required", value="false"),
        AppSetting(key="email_domains", value='["example.com"]'),
    ])
    db_session.commit()
    data = client.get("/api/settings", headers=admin_headers).json()["data"]
    assert data["approval_required"] is True and data["approval_optional"] is False
    reg = client.post(
        "/api/auth/register",
        json={"email": "nobody@example.com", "password": "long-enough-pass", "full_name": "Nobody"},
    )
    assert reg.json()["data"]["status"] == "pending"
    body = {"email": "nobody@example.com", "password": "long-enough-pass"}
    assert client.post("/api/auth/login", json=body).status_code == 403
    # the other settings can still be saved
    assert client.patch("/api/settings", json={"email_domains": []}, headers=admin_headers).status_code == 200


def test_no_approval_registers_active_with_default_profile(client, db_session, admin_headers, monkeypatch):
    monkeypatch.setattr(starter, "APPROVAL_OPTIONAL", True)
    resp = client.patch(
        "/api/settings",
        json={"approval_required": False, "email_domains": ["example.com"]},
        headers=admin_headers,
    )
    assert resp.status_code == 200, resp.text

    reg = client.post(
        "/api/auth/register",
        json={"email": "joiner@example.com", "password": "long-enough-pass", "full_name": "Joiner"},
    )
    assert reg.status_code == 201, reg.text
    assert reg.json()["data"]["status"] == "active"
    engineer_id = db_session.query(AccessProfile).filter_by(name=DEFAULT_JOINER).one().id
    assert reg.json()["data"]["profile_id"] == engineer_id

    # Active straight away: no approval step needed to sign in.
    assert login(client, "joiner@example.com", "long-enough-pass")


def test_session_hours_applies_to_new_tokens(client, admin_headers, engineer_headers):
    resp = client.patch("/api/settings", json={"session_hours": 1}, headers=admin_headers)
    assert resp.status_code == 200, resp.text

    token = login(client, "eng@example.com")
    remaining = decode_token(token)["exp"] - datetime.now(timezone.utc).timestamp()
    assert 55 * 60 < remaining <= 60 * 60 + 5, remaining


def test_module_off_hides_for_head_too(client, admin_headers):
    resp = client.patch("/api/settings", json={"modules_off": ["tickets"]}, headers=admin_headers)
    assert resp.status_code == 200, resp.text
    assert resp.json()["data"]["modules_off"] == ["tickets"]

    me = client.get("/api/users/me", headers=admin_headers).json()["data"]
    assert me["access"]["tickets"]["level"] == "hidden"
    assert me["access"]["admin"]["level"] == "manage"  # never hidden, even via modules_off


def test_admin_cannot_be_switched_off_422(client, admin_headers):
    resp = client.patch("/api/settings", json={"modules_off": ["admin"]}, headers=admin_headers)
    assert resp.status_code == 422


def test_unknown_key_rejected_422(client, admin_headers):
    resp = client.patch("/api/settings", json={"secret_key": "nope"}, headers=admin_headers)
    assert resp.status_code == 422


def test_default_profile_id_must_exist(client, admin_headers):
    resp = client.patch(
        "/api/settings", json={"default_profile_id": 999999}, headers=admin_headers
    )
    assert resp.status_code == 422


def test_cannot_delete_default_profile(client, db_session, admin_headers):
    engineer_id = db_session.query(AccessProfile).filter_by(name=DEFAULT_JOINER).one().id
    resp = client.delete(f"/api/access/profiles/{engineer_id}", headers=admin_headers)
    assert resp.status_code == 409
    assert "default" in resp.json()["detail"].lower()


def test_setting_change_is_audited(client, db_session, admin_headers):
    resp = client.patch("/api/settings", json={"session_hours": 24}, headers=admin_headers)
    assert resp.status_code == 200, resp.text
    history = client.get("/api/access/history?kind=setting", headers=admin_headers).json()["data"]
    assert any(
        row["action"] == "setting_update"
        and row["detail"]["before"] == {"session_hours": 12}
        and row["detail"]["after"] == {"session_hours": 24}
        for row in history
    ), history


# ---------- default joiner is stored by id, not looked up by name ----------


def test_default_joiner_survives_renaming_its_profile(client, db_session, admin_headers):
    from app.models import UserStatus
    from tests.conftest import make_user

    engineer_id = db_session.query(AccessProfile).filter_by(name=DEFAULT_JOINER).one().id
    resp = client.patch(
        f"/api/access/profiles/{engineer_id}", json={"name": "Joiner"}, headers=admin_headers
    )
    assert resp.status_code == 200, resp.text

    settings = client.get("/api/settings", headers=admin_headers).json()["data"]
    assert settings["default_profile_id"] == engineer_id

    # Still the default joiner profile, so still undeletable.
    resp = client.delete(f"/api/access/profiles/{engineer_id}", headers=admin_headers)
    assert resp.status_code == 409
    assert "default" in resp.json()["detail"].lower()

    pending = make_user(db_session, "renamed-joiner@example.com", status=UserStatus.pending)
    resp = client.post(f"/api/users/{pending.id}/approve", json={}, headers=admin_headers)
    assert resp.status_code == 200, resp.text
    assert resp.json()["data"]["profile_id"] == engineer_id


def test_default_joiner_row_is_seeded_at_startup(client, db_session):
    from app.models import AppSetting

    engineer_id = db_session.query(AccessProfile).filter_by(name=DEFAULT_JOINER).one().id
    row = db_session.get(AppSetting, "default_profile_id")
    assert row is not None
    assert row.value == str(engineer_id)


# ---------- approval can't be switched off while joiners would get Admin: manage ----------


def _profile_id(db_session, name: str) -> int:
    return db_session.query(AccessProfile).filter_by(name=name).one().id


def test_approval_off_refused_while_default_joiner_manages_admin(client, db_session, admin_headers, monkeypatch):
    monkeypatch.setattr(starter, "APPROVAL_OPTIONAL", True)
    head_id = _profile_id(db_session, "Head")
    resp = client.patch(
        "/api/settings", json={"default_profile_id": head_id}, headers=admin_headers
    )
    assert resp.status_code == 200, resp.text

    resp = client.patch("/api/settings", json={"approval_required": False}, headers=admin_headers)
    assert resp.status_code == 422
    assert "admin" in resp.json()["detail"].lower()
    settings = client.get("/api/settings", headers=admin_headers).json()["data"]
    assert settings["approval_required"] is True


def test_admin_manage_default_refused_while_approval_off(client, db_session, admin_headers, monkeypatch):
    monkeypatch.setattr(starter, "APPROVAL_OPTIONAL", True)
    resp = client.patch(
        "/api/settings",
        json={"approval_required": False, "email_domains": ["example.com"]},
        headers=admin_headers,
    )
    assert resp.status_code == 200, resp.text

    head_id = _profile_id(db_session, "Head")
    resp = client.patch(
        "/api/settings", json={"default_profile_id": head_id}, headers=admin_headers
    )
    assert resp.status_code == 422
    assert "admin" in resp.json()["detail"].lower()
    settings = client.get("/api/settings", headers=admin_headers).json()["data"]
    assert settings["default_profile_id"] == _profile_id(db_session, DEFAULT_JOINER)


def test_approval_off_and_admin_default_together_refused(client, db_session, admin_headers, monkeypatch):
    monkeypatch.setattr(starter, "APPROVAL_OPTIONAL", True)
    resp = client.patch(
        "/api/settings",
        json={"approval_required": False, "default_profile_id": _profile_id(db_session, "Head")},
        headers=admin_headers,
    )
    assert resp.status_code == 422


# ---------- modules_off also closes a module's non-user paths ----------

SWITCHED_OFF = "This part of SVCLand is switched off."


def _switch_off(client, admin_headers, *modules: str) -> None:
    resp = client.patch(
        "/api/settings", json={"modules_off": list(modules)}, headers=admin_headers
    )
    assert resp.status_code == 200, resp.text


def test_requests_off_closes_public_intake(client, admin_headers):
    _switch_off(client, admin_headers, "requests")
    resp = client.post(
        "/api/intake",
        json={
            "requester_name": "Walk-in",
            "requester_email": "walkin@example.com",
            "summary": "Printer jam",
        },
    )
    assert resp.status_code == 403
    assert resp.json()["detail"] == SWITCHED_OFF


def test_tickets_off_closes_upload_key_ingest(client, admin_headers):
    resp = client.post("/api/upload-keys", headers=admin_headers, json={"name": "Nightly"})
    assert resp.status_code == 201, resp.text
    key = {"Authorization": f"Bearer {resp.json()['data']['token']}"}
    _switch_off(client, admin_headers, "tickets")

    resp = client.post("/api/tickets/upload", headers=key)
    assert resp.status_code == 403
    assert resp.json()["detail"] == SWITCHED_OFF
