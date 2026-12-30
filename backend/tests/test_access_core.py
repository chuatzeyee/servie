import json

import pytest
from fastapi import Depends, FastAPI, status
from fastapi.testclient import TestClient

from app.access import (
    DEFAULT_JOINER,
    MODULES,
    SCOPED,
    SEED_PROFILES,
    Grant,
    Level,
    Scope,
    effective_access,
    has,
    require_access,
    seed_access,
)
from app.db import get_db
from app.deps import get_current_user
from app.models import AccessProfile, AuditLog, ProfileGrant, Role, User, UserOverride, UserStatus
from app.optional import MANAGERS_ONLY
from app.org import seed_org
from tests.conftest import login, make_user


def test_seed_profiles_cover_every_module():
    assert set(SEED_PROFILES.keys()) == {"Head", "Team Leader", "Engineer", "Assistant"}
    for name, grants in SEED_PROFILES.items():
        assert set(grants.keys()) == set(MODULES), name
        for module, grant in grants.items():
            assert isinstance(grant, Grant)
            if module in SCOPED:
                assert grant.scope == Scope.everyone
            else:
                assert grant.scope is None


def test_head_seed_is_manage_everywhere():
    head = SEED_PROFILES["Head"]
    for module in MODULES:
        assert head[module].level == Level.manage, module


def test_team_leader_seed_exceptions():
    tl = SEED_PROFILES["Team Leader"]
    assert tl["admin"].level == Level.hidden
    assert tl["leave"].level == Level.edit
    assert tl["requests"].level == Level.edit
    for module in MODULES:
        if module in ("admin", "leave", "requests", *MANAGERS_ONLY):
            continue
        assert tl[module].level == Level.manage, module


def test_engineer_seed():
    eng = SEED_PROFILES["Engineer"]
    assert eng["stocktake"].level == Level.hidden
    assert eng["admin"].level == Level.hidden
    for module in MODULES:
        if module in ("stocktake", "admin", *MANAGERS_ONLY):
            continue
        assert eng[module].level == Level.edit, module


def test_assistant_seed():
    assistant = SEED_PROFILES["Assistant"]
    assert assistant["stocktake"].level == Level.edit
    assert assistant["requests"].level == Level.view
    assert assistant["tasks"].level == Level.edit
    # otherwise matches Engineer
    assert assistant["admin"].level == Level.hidden


def test_user_without_profile_falls_back_to_role(db_session):
    user = make_user(db_session, "fallback@example.com", role=Role.manager)
    assert user.profile_id is None
    grants = effective_access(db_session, user)
    assert grants == SEED_PROFILES["Team Leader"]


def test_profile_id_pointing_to_deleted_profile_falls_back_to_role(db_session):
    # On a fresh DB the FK forbids ever persisting a dangling profile_id; this
    # simulates a database from before the foreign key (a plain INTEGER column), where it can
    # happen, by never flushing the stale value to the database.
    seed_access(db_session)
    user = make_user(db_session, "dangling@example.com", role=Role.engineer)
    user.profile_id = 999999
    with db_session.no_autoflush:
        grants = effective_access(db_session, user)
    assert grants == SEED_PROFILES["Engineer"]


def test_override_replaces_field_by_field(db_session):
    user = make_user(db_session, "override@example.com", role=Role.engineer)
    db_session.add(UserOverride(user_id=user.id, module="tasks", level="manage", scope=None))
    db_session.commit()
    grants = effective_access(db_session, user)
    base = SEED_PROFILES["Engineer"]["tasks"]
    assert grants["tasks"].level == Level.manage
    assert grants["tasks"].scope == base.scope  # scope untouched by the override


def test_override_scope_only_keeps_profile_level(db_session):
    user = make_user(db_session, "override2@example.com", role=Role.engineer)
    db_session.add(UserOverride(user_id=user.id, module="leave", level=None, scope="own"))
    db_session.commit()
    grants = effective_access(db_session, user)
    base = SEED_PROFILES["Engineer"]["leave"]
    assert grants["leave"].level == base.level
    assert grants["leave"].scope == Scope.own


def test_seed_access_assigns_profiles_by_role_and_is_idempotent(db_session):
    seed_org(db_session)
    head = make_user(db_session, "head-seed@example.com", role=Role.admin)
    manager = make_user(db_session, "manager-seed@example.com", role=Role.manager)
    engineer = make_user(db_session, "engineer-seed@example.com", role=Role.engineer)
    assistant = make_user(db_session, "assistant-seed@example.com", role=Role.assistant)

    seed_access(db_session)
    seed_access(db_session)  # idempotent: no duplicate profiles

    assert db_session.query(AccessProfile).count() == 4
    assert db_session.query(ProfileGrant).count() == 4 * len(MODULES)

    by_name = {p.name: p.id for p in db_session.query(AccessProfile).all()}
    db_session.refresh(head)
    db_session.refresh(manager)
    db_session.refresh(engineer)
    db_session.refresh(assistant)
    assert head.profile_id == by_name["Head"]
    assert manager.profile_id == by_name["Team Leader"]
    assert engineer.profile_id == by_name["Engineer"]
    assert assistant.profile_id == by_name["Assistant"]


def test_approve_assigns_default_joiner_profile(client, db_session, admin_headers):
    pending = make_user(
        db_session, "joiner@example.com", role=Role.engineer, status=UserStatus.pending
    )
    resp = client.post(f"/api/users/{pending.id}/approve", json={}, headers=admin_headers)
    assert resp.status_code == 200, resp.text
    db_session.refresh(pending)
    default_profile = db_session.query(AccessProfile).filter_by(name=DEFAULT_JOINER).one()
    assert pending.profile_id == default_profile.id


def test_approve_uses_given_profile_id_when_it_exists(client, db_session, admin_headers):
    pending = make_user(db_session, "joiner2@example.com", role=Role.engineer)
    pending.status = UserStatus.pending
    db_session.commit()
    head_profile = db_session.query(AccessProfile).filter_by(name="Head").one()
    resp = client.post(
        f"/api/users/{pending.id}/approve",
        json={"profile_id": head_profile.id},
        headers=admin_headers,
    )
    assert resp.status_code == 200, resp.text
    db_session.refresh(pending)
    assert pending.profile_id == head_profile.id


def test_approve_without_profile_id_always_defaults_to_engineer(client, db_session, admin_headers):
    """ApproveIn carries no `role` (there is no `set_role` any more): approving
    without a `profile_id`, when the user has no profile yet, assigns the Engineer
    profile, regardless of the pending user's legacy `role` column."""
    manager_pending = make_user(
        db_session, "approve-mgr@example.com", role=Role.manager, status=UserStatus.pending
    )
    resp = client.post(f"/api/users/{manager_pending.id}/approve", json={}, headers=admin_headers)
    assert resp.status_code == 200, resp.text
    db_session.refresh(manager_pending)
    engineer = db_session.query(AccessProfile).filter_by(name="Engineer").one()
    assert manager_pending.profile_id == engineer.id

    admin_pending = make_user(
        db_session, "approve-admin@example.com", role=Role.admin, status=UserStatus.pending
    )
    resp = client.post(f"/api/users/{admin_pending.id}/approve", json={}, headers=admin_headers)
    assert resp.status_code == 200, resp.text
    db_session.refresh(admin_pending)
    assert admin_pending.profile_id == engineer.id


def test_approve_without_profile_id_keeps_existing_valid_profile(client, db_session, admin_headers):
    """Re-activating someone who already has a valid profile (e.g. a disabled administrator)
    must not demote them to Engineer just because `profile_id` was omitted."""
    head_profile = db_session.query(AccessProfile).filter_by(name="Head").one()
    disabled_head = make_user(
        db_session, "disabled-head@example.com", role=Role.admin, status=UserStatus.disabled
    )
    disabled_head.profile_id = head_profile.id
    db_session.commit()

    resp = client.post(f"/api/users/{disabled_head.id}/approve", json={}, headers=admin_headers)
    assert resp.status_code == 200, resp.text
    db_session.refresh(disabled_head)
    assert disabled_head.profile_id == head_profile.id
    assert disabled_head.status.value == "active"


def test_approve_audit_detail_is_before_after_shape(client, db_session, admin_headers):
    pending = make_user(
        db_session, "approve-audit@example.com", role=Role.assistant, status=UserStatus.pending
    )
    resp = client.post(f"/api/users/{pending.id}/approve", json={}, headers=admin_headers)
    assert resp.status_code == 200, resp.text

    row = (
        db_session.query(AuditLog)
        .filter_by(action="approve_user", entity_id=pending.id)
        .order_by(AuditLog.id.desc())
        .first()
    )
    detail = json.loads(row.detail)
    assert set(detail.keys()) == {"before", "after"}
    assert detail["before"] == {"status": "pending", "profile_id": None}
    engineer_profile = db_session.query(AccessProfile).filter_by(name="Engineer").one()
    assert detail["after"] == {
        "status": "active",
        "profile_id": engineer_profile.id,
    }


def test_has_respects_level_ordering(db_session):
    user = make_user(db_session, "haslevel@example.com", role=Role.assistant)
    assert has(db_session, user, "stocktake", Level.edit)
    assert not has(db_session, user, "stocktake", Level.manage)
    assert has(db_session, user, "admin", Level.hidden)
    assert not has(db_session, user, "admin", Level.view)


def test_require_access_rejects_unknown_module():
    with pytest.raises(ValueError, match="bogus_module"):
        require_access("bogus_module", Level.view)


def _probe_app(db_session, user, module="admin", level=Level.manage):
    app = FastAPI()

    @app.get("/probe")
    def probe(user: User = Depends(require_access(module, level))):
        return {"ok": True, "user_id": user.id}

    app.dependency_overrides[get_db] = lambda: db_session
    app.dependency_overrides[get_current_user] = lambda: user
    return app


def test_require_access_403_text(db_session):
    user = make_user(db_session, "probe-user@example.com", role=Role.engineer)
    with TestClient(_probe_app(db_session, user)) as probe_client:
        resp = probe_client.get("/probe")
    assert resp.status_code == status.HTTP_403_FORBIDDEN
    assert resp.json()["detail"] == "You don't have access to this. Ask an administrator"


def test_require_access_allows_sufficient_level(db_session):
    user = make_user(db_session, "probe-admin@example.com", role=Role.admin)
    with TestClient(_probe_app(db_session, user)) as probe_client:
        resp = probe_client.get("/probe")
    assert resp.status_code == 200
    assert resp.json() == {"ok": True, "user_id": user.id}


def test_me_includes_access_map_covering_every_module(client, db_session):
    make_user(db_session, "accessmap@example.com", role=Role.engineer)
    token = login(client, "accessmap@example.com")
    resp = client.get("/api/users/me", headers={"Authorization": f"Bearer {token}"})
    assert resp.status_code == 200, resp.text
    access = resp.json()["data"]["access"]
    assert set(access.keys()) == set(MODULES)
    assert access["stocktake"] == {"level": "hidden", "scope": None}


def test_login_response_includes_access_map(client, db_session):
    make_user(db_session, "loginaccess@example.com", role=Role.assistant)
    resp = client.post(
        "/api/auth/login",
        json={"email": "loginaccess@example.com", "password": "correct-horse-battery"},
    )
    assert resp.status_code == 200, resp.text
    access = resp.json()["data"]["user"]["access"]
    assert set(access.keys()) == set(MODULES)
    assert access["stocktake"] == {"level": "edit", "scope": None}


def test_list_users_reports_has_overrides(client, db_session, admin_headers):
    plain = make_user(db_session, "plain@example.com", role=Role.engineer)
    tweaked = make_user(db_session, "tweaked@example.com", role=Role.engineer)
    db_session.add(UserOverride(user_id=tweaked.id, module="tasks", level="manage", scope=None))
    db_session.commit()

    resp = client.get("/api/users", headers=admin_headers)
    assert resp.status_code == 200, resp.text
    by_email = {u["email"]: u for u in resp.json()["data"]}
    assert by_email["plain@example.com"]["has_overrides"] is False
    assert by_email["tweaked@example.com"]["has_overrides"] is True


def test_list_users_never_includes_an_access_map(client, db_session):
    # GET /api/users is an ungated picker endpoint everyone signed in can call (collaborator/
    # assignee pickers); it must never leak a colleague's access map (or run effective_access per
    # colleague) the way /users/me and login do for the caller's own.
    make_user(db_session, "picker-caller@example.com", role=Role.engineer)
    make_user(db_session, "picker-other@example.com", role=Role.admin)
    token = login(client, "picker-caller@example.com")
    resp = client.get("/api/users", headers={"Authorization": f"Bearer {token}"})
    assert resp.status_code == 200, resp.text
    users = resp.json()["data"]
    assert len(users) >= 2
    for entry in users:
        assert entry.get("access") is None


def test_seed_access_leaves_pending_users_without_a_profile(db_session):
    """Pending sign-ups get their profile at approval (the joiner default, or the one the
    Head picks), never from their legacy role at startup."""
    seed_org(db_session)
    pending = make_user(
        db_session, "pending-seed@example.com", role=Role.admin, status=UserStatus.pending
    )
    disabled = make_user(
        db_session, "disabled-seed@example.com", role=Role.manager, status=UserStatus.disabled
    )

    seed_access(db_session)

    db_session.refresh(pending)
    db_session.refresh(disabled)
    assert pending.profile_id is None
    team_leader = db_session.query(AccessProfile).filter_by(name="Team Leader").one()
    assert disabled.profile_id == team_leader.id


def test_list_users_hides_profile_and_overrides_from_non_admins(client, db_session):
    caller = make_user(db_session, "picker-plain@example.com", role=Role.engineer)
    tweaked = make_user(db_session, "picker-tweaked@example.com", role=Role.engineer)
    db_session.add(UserOverride(user_id=tweaked.id, module="tasks", level="manage", scope=None))
    db_session.commit()

    token = login(client, caller.email)
    resp = client.get("/api/users", headers={"Authorization": f"Bearer {token}"})
    assert resp.status_code == 200, resp.text
    for entry in resp.json()["data"]:
        assert entry.get("profile_id") is None, entry["email"]
        assert entry.get("has_overrides") is None, entry["email"]


def test_list_users_shows_profile_and_overrides_to_admins(client, db_session, admin_headers):
    head_profile = db_session.query(AccessProfile).filter_by(name="Head").one()
    target = make_user(db_session, "picker-head@example.com", role=Role.admin)
    target.profile_id = head_profile.id
    db_session.commit()

    resp = client.get("/api/users", headers=admin_headers)
    assert resp.status_code == 200, resp.text
    by_email = {u["email"]: u for u in resp.json()["data"]}
    assert by_email["picker-head@example.com"]["profile_id"] == head_profile.id
    assert by_email["picker-head@example.com"]["has_overrides"] is False
