"""The admin access API — profile CRUD, per-user overrides, the
lock-out guard, and the access-history feed."""

import pytest
from fastapi import HTTPException

from app.access import MODULES, SCOPED, assert_admin_remains
from app.models import AccessProfile, ProfileGrant, Role, User, UserOverride, UserStatus
from tests.conftest import auth_headers, make_user


def _profile_id(db, name: str) -> int:
    return db.query(AccessProfile).filter_by(name=name).one().id


# ---------- GET /modules ----------


def test_list_modules(client, admin_headers):
    resp = client.get("/api/access/modules", headers=admin_headers)
    assert resp.status_code == 200, resp.text
    rows = resp.json()["data"]
    assert [r["key"] for r in rows] == list(MODULES)
    by_key = {r["key"]: r for r in rows}
    assert by_key["admin"]["label"] == "Admin"
    assert by_key["ask"]["label"] == "IT help"
    assert by_key["tasks"]["label"] == "Tasks (Board, Timeline, Table)"
    for module in MODULES:
        assert by_key[module]["scoped"] == (module in SCOPED)


def test_modules_forbidden_for_non_admin(client, engineer_headers):
    assert client.get("/api/access/modules", headers=engineer_headers).status_code == 403


# ---------- profile CRUD ----------


def test_list_profiles_seeded(client, admin_headers):
    resp = client.get("/api/access/profiles", headers=admin_headers)
    assert resp.status_code == 200, resp.text
    names = {p["name"] for p in resp.json()["data"]}
    assert names == {"Head", "Team Leader", "Engineer", "Assistant"}
    head = next(p for p in resp.json()["data"] if p["name"] == "Head")
    assert head["grants"]["admin"] == {"level": "manage", "scope": None}
    assert head["grants"]["tasks"] == {"level": "manage", "scope": "everyone"}


def test_create_profile_default_hidden(client, admin_headers):
    resp = client.post("/api/access/profiles", json={"name": "Blank"}, headers=admin_headers)
    assert resp.status_code == 201, resp.text
    data = resp.json()["data"]
    assert data["user_count"] == 0
    for module in MODULES:
        grant = data["grants"][module]
        assert grant["level"] == "hidden"
        assert grant["scope"] == ("everyone" if module in SCOPED else None)


def test_create_profile_copy_from(client, db_session, admin_headers):
    engineer_id = _profile_id(db_session, "Engineer")
    resp = client.post(
        "/api/access/profiles", json={"name": "Engineer Copy", "copy_from": engineer_id},
        headers=admin_headers,
    )
    assert resp.status_code == 201, resp.text
    copy_grants = resp.json()["data"]["grants"]
    original_grants = client.get("/api/access/profiles", headers=admin_headers).json()["data"]
    original = next(p for p in original_grants if p["id"] == engineer_id)
    assert copy_grants == original["grants"]


def test_update_profile_name_and_grants(client, db_session, admin_headers):
    profile_id = _profile_id(db_session, "Assistant")
    resp = client.patch(
        f"/api/access/profiles/{profile_id}",
        json={"name": "Assistant Renamed", "grants": {"stocktake": {"level": "view"}}},
        headers=admin_headers,
    )
    assert resp.status_code == 200, resp.text
    data = resp.json()["data"]
    assert data["name"] == "Assistant Renamed"
    assert data["grants"]["stocktake"] == {"level": "view", "scope": None}
    # other grants untouched
    assert data["grants"]["requests"] == {"level": "view", "scope": None}


def test_update_profile_keeps_existing_scope_when_only_level_given(client, db_session, admin_headers):
    resp = client.post("/api/access/profiles", json={"name": "ScopeKeep"}, headers=admin_headers)
    profile_id = resp.json()["data"]["id"]
    client.patch(
        f"/api/access/profiles/{profile_id}",
        json={"grants": {"tasks": {"level": "edit", "scope": "teams"}}},
        headers=admin_headers,
    )

    resp = client.patch(
        f"/api/access/profiles/{profile_id}",
        json={"grants": {"tasks": {"level": "manage"}}},
        headers=admin_headers,
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["data"]["grants"]["tasks"] == {"level": "manage", "scope": "teams"}


def test_profile_edit_applies_to_all_members(client, db_session, admin_headers):
    resp = client.post("/api/access/profiles", json={"name": "Shared"}, headers=admin_headers)
    profile_id = resp.json()["data"]["id"]
    u1 = make_user(db_session, "member1@example.com")
    u2 = make_user(db_session, "member2@example.com")
    u1.profile_id = profile_id
    u2.profile_id = profile_id
    db_session.commit()

    resp = client.patch(
        f"/api/access/profiles/{profile_id}",
        json={"grants": {"tasks": {"level": "manage"}}},
        headers=admin_headers,
    )
    assert resp.status_code == 200, resp.text

    for uid in (u1.id, u2.id):
        g = client.get(f"/api/access/users/{uid}", headers=admin_headers).json()["data"]
        assert g["effective"]["tasks"] == {"level": "manage", "scope": "everyone"}


def test_delete_profile_in_use_409(client, db_session, admin_headers):
    resp = client.post("/api/access/profiles", json={"name": "Temp"}, headers=admin_headers)
    profile_id = resp.json()["data"]["id"]
    target = make_user(db_session, "temp-user@example.com")
    target.profile_id = profile_id
    db_session.commit()

    resp = client.delete(f"/api/access/profiles/{profile_id}", headers=admin_headers)
    assert resp.status_code == 409, resp.text

    target.profile_id = None
    db_session.commit()
    resp = client.delete(f"/api/access/profiles/{profile_id}", headers=admin_headers)
    assert resp.status_code == 200, resp.text
    assert db_session.get(AccessProfile, profile_id) is None


# ---------- per-user profile / overrides ----------


def test_set_user_profile(client, db_session, admin_headers):
    target = make_user(db_session, "assign-target@example.com", role=Role.engineer)
    head_id = _profile_id(db_session, "Head")
    resp = client.put(
        f"/api/access/users/{target.id}/profile", json={"profile_id": head_id}, headers=admin_headers
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["data"]["profile_id"] == head_id
    assert resp.json()["data"]["effective"]["admin"]["level"] == "manage"


def test_hiding_a_module_from_one_person_takes_it_away(client, db_session, admin_headers):
    """Level.hidden is 0: it was once read as "nothing set", and the person kept their access."""
    headers = auth_headers(client, db_session, "hidden-target@example.com")
    target = db_session.query(User).filter_by(email="hidden-target@example.com").one()
    assert client.get("/api/tickets/rows", headers=headers).status_code == 200
    resp = client.put(f"/api/access/users/{target.id}/overrides",
                      json={"overrides": {"tickets": {"level": "hidden"}}}, headers=admin_headers)
    assert resp.json()["data"]["overrides"]["tickets"]["level"] == "hidden"
    assert client.get("/api/tickets/rows", headers=headers).status_code == 403


def test_override_and_reset(client, db_session, admin_headers):
    target = make_user(db_session, "override-target@example.com", role=Role.engineer)
    resp = client.put(
        f"/api/access/users/{target.id}/overrides",
        json={"overrides": {"tasks": {"level": "manage"}}},
        headers=admin_headers,
    )
    assert resp.status_code == 200, resp.text
    data = resp.json()["data"]
    assert data["overrides"]["tasks"] == {"level": "manage", "scope": None}
    assert data["effective"]["tasks"] == {"level": "manage", "scope": "everyone"}

    resp = client.get(f"/api/access/users/{target.id}", headers=admin_headers)
    assert resp.json()["data"]["overrides"]["tasks"]["level"] == "manage"

    # {} resets to the profile
    resp = client.put(
        f"/api/access/users/{target.id}/overrides", json={"overrides": {}}, headers=admin_headers
    )
    assert resp.status_code == 200, resp.text
    data = resp.json()["data"]
    assert data["overrides"] == {}
    assert data["effective"]["tasks"] == {"level": "edit", "scope": "everyone"}


# ---------- validation ----------


def test_validation_422(client, db_session, admin_headers):
    profile_id = _profile_id(db_session, "Engineer")
    target = make_user(db_session, "valtarget@example.com")

    cases = [
        ("PATCH", f"/api/access/profiles/{profile_id}", {"grants": {"not_a_module": {"level": "edit"}}}),
        ("PATCH", f"/api/access/profiles/{profile_id}", {"grants": {"tickets": {"level": "superadmin"}}}),
        (
            "PATCH",
            f"/api/access/profiles/{profile_id}",
            {"grants": {"tickets": {"level": "edit", "scope": "everyone"}}},
        ),
        ("PUT", f"/api/access/users/{target.id}/overrides", {"overrides": {"nope": {"level": "edit"}}}),
        ("PUT", f"/api/access/users/{target.id}/overrides", {"overrides": {"tickets": {"scope": "everyone"}}}),
        ("PUT", f"/api/access/users/{target.id}/overrides", {"overrides": {"tasks": {"level": "bogus"}}}),
        # an override entry with neither level nor scope is a no-op and rejected outright
        ("PUT", f"/api/access/users/{target.id}/overrides", {"overrides": {"tasks": {}}}),
    ]
    for method, url, body in cases:
        resp = client.request(method, url, json=body, headers=admin_headers)
        assert resp.status_code == 422, (url, body, resp.text)


def test_history_bad_kind_422(client, admin_headers):
    resp = client.get("/api/access/history?kind=bogus", headers=admin_headers)
    assert resp.status_code == 422


# ---------- lock-out protection ----------


def test_lockout_profile_edit(client, db_session, admin_headers):
    admin_user = db_session.query(User).filter_by(email="head@example.com").one()
    head_profile = db_session.query(AccessProfile).filter_by(name="Head").one()
    admin_user.profile_id = head_profile.id
    db_session.commit()

    resp = client.patch(
        f"/api/access/profiles/{head_profile.id}",
        json={"grants": {"admin": {"level": "view"}}},
        headers=admin_headers,
    )
    assert resp.status_code == 409
    assert resp.json()["detail"] == "This would leave nobody able to manage Admin."

    db_session.expire_all()
    unchanged = (
        db_session.query(ProfileGrant)
        .filter_by(profile_id=head_profile.id, module="admin")
        .one()
    )
    assert unchanged.level == "manage"


def test_lockout_own_override(client, db_session, admin_headers):
    admin1 = db_session.query(User).filter_by(email="head@example.com").one()
    make_user(db_session, "head2@example.com", role=Role.admin)  # a second admin keeps the system safe

    resp = client.put(
        f"/api/access/users/{admin1.id}/overrides",
        json={"overrides": {"admin": {"level": "view"}}},
        headers=admin_headers,
    )
    assert resp.status_code == 409
    assert resp.json()["detail"] == "You can't remove your own Admin access."

    assert db_session.query(UserOverride).filter_by(user_id=admin1.id).all() == []


def test_lockout_own_profile_reassignment(client, db_session, admin_headers):
    admin_user = db_session.query(User).filter_by(email="head@example.com").one()
    make_user(db_session, "head2@example.com", role=Role.admin)  # a second admin keeps the system safe
    engineer_id = _profile_id(db_session, "Engineer")

    resp = client.put(
        f"/api/access/users/{admin_user.id}/profile",
        json={"profile_id": engineer_id},
        headers=admin_headers,
    )
    assert resp.status_code == 409
    assert resp.json()["detail"] == "You can't remove your own Admin access."

    db_session.expire_all()
    unchanged = db_session.get(User, admin_user.id)
    assert unchanged.profile_id != engineer_id


def test_lockout_rolls_back_disable_and_delete(client, db_session, admin_headers, monkeypatch):
    target = make_user(db_session, "rollback-target@example.com", role=Role.engineer)

    def _forced_lockout(db, actor):
        raise HTTPException(409, "forced for test")

    monkeypatch.setattr("app.routes.users.assert_admin_remains", _forced_lockout)

    resp = client.post(f"/api/users/{target.id}/disable", headers=admin_headers)
    assert resp.status_code == 409
    db_session.expire_all()
    assert db_session.get(User, target.id).status == UserStatus.active

    resp = client.delete(f"/api/users/{target.id}", headers=admin_headers)
    assert resp.status_code == 409
    db_session.expire_all()
    assert db_session.get(User, target.id) is not None


def test_lockout_deactivate_last_admin(db_session):
    solo = make_user(db_session, "solo-admin@example.com", role=Role.admin)
    solo.status = UserStatus.disabled
    db_session.flush()

    with pytest.raises(HTTPException) as exc_info:
        assert_admin_remains(db_session, solo)
    assert exc_info.value.status_code == 409
    assert exc_info.value.detail == "This would leave nobody able to manage Admin."


def test_lockout_delete_last_admin(db_session):
    solo = make_user(db_session, "solo-admin2@example.com", role=Role.admin)
    solo_id = solo.id
    db_session.delete(solo)
    db_session.flush()

    with pytest.raises(HTTPException) as exc_info:
        assert_admin_remains(db_session, solo)
    assert exc_info.value.status_code == 409
    assert exc_info.value.detail == "This would leave nobody able to manage Admin."
    assert db_session.get(User, solo_id) is None


# ---------- history ----------


def test_history_filters_and_before_after(client, db_session, admin_headers):
    me = client.get("/api/users/me", headers=admin_headers).json()["data"]
    client.post("/api/org/titles", json={"name": "Historian"}, headers=admin_headers)
    create_resp = client.post(
        "/api/access/profiles", json={"name": "HistoryProfile"}, headers=admin_headers
    )
    target = make_user(db_session, "hist-target@example.com", role=Role.engineer)
    client.put(
        f"/api/access/users/{target.id}/overrides",
        json={"overrides": {"tasks": {"level": "manage"}}},
        headers=admin_headers,
    )
    client.put(
        f"/api/access/users/{target.id}/profile",
        json={"profile_id": _profile_id(db_session, "Team Leader")},
        headers=admin_headers,
    )
    client.post("/api/tasks", json={"title": "irrelevant to access history"}, headers=admin_headers)

    resp = client.get("/api/access/history", headers=admin_headers)
    assert resp.status_code == 200, resp.text
    rows = resp.json()["data"]
    assert len(rows) >= 4
    assert all(
        r["kind"] in {"org", "profile", "override", "user", "setting", "view_as"} for r in rows
    )
    assert not any(r["action"] == "create_task" for r in rows)
    assert [r["id"] for r in rows] == sorted((r["id"] for r in rows), reverse=True)
    assert rows[0]["actor"]["id"] == me["id"]

    org_only = client.get("/api/access/history?kind=org", headers=admin_headers).json()["data"]
    assert org_only and all(r["kind"] == "org" for r in org_only)
    assert any(r["action"] == "org_create_title" for r in org_only)

    # detail is parsed JSON, not a raw string
    profile_create_row = next(r for r in rows if r["action"] == "profile_create")
    assert profile_create_row["detail"]["after"]["name"] == "HistoryProfile"
    assert profile_create_row["detail"]["after"]["id"] == create_resp.json()["data"]["id"]

    # user_id matches changes made BY this person...
    mine = client.get(f"/api/access/history?user_id={me['id']}", headers=admin_headers).json()["data"]
    assert mine and all(r["actor"]["id"] == me["id"] for r in mine)
    assert any(r["action"] == "user_set_profile" for r in mine)  # admin acted on target, but is the actor

    # ...and changes made TO this person (entity_type="user", entity_id=target), even when the
    # actor was someone else (the admin, not the target).
    theirs = client.get(f"/api/access/history?user_id={target.id}", headers=admin_headers).json()["data"]
    assert theirs
    assert all(
        r["actor"]["id"] == target.id or (r["entity_type"] == "user" and r["entity_id"] == target.id)
        for r in theirs
    )
    assert any(r["action"] == "user_set_profile" and r["actor"]["id"] == me["id"] for r in theirs)

    cursor = rows[1]["id"]
    rest = client.get(f"/api/access/history?before_id={cursor}", headers=admin_headers).json()["data"]
    assert all(r["id"] < cursor for r in rest)
    assert rest == rows[2 : 2 + len(rest)]
