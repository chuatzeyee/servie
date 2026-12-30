"""View as... -- a read-only, 30-minute impersonation session for
admins, audited at start and end."""

import json
from datetime import datetime, timedelta, timezone

import jwt as pyjwt

from app.config import get_settings
from app.models import AccessProfile, AuditLog, Role, User, UserStatus
from tests.conftest import make_user


def _expired_view_as_token(viewer_id: int, target_id: int) -> str:
    """A view-as token whose `exp` is already in the past -- built with the same
    pyjwt encode/secret as app.security, since no freezegun is installed."""
    settings = get_settings()
    payload = {
        "sub": str(target_id),
        "va": str(viewer_id),
        "exp": datetime.now(timezone.utc) - timedelta(minutes=1),
    }
    return pyjwt.encode(payload, settings.secret_key, algorithm="HS256")


def _start_view_as(client, admin_headers, target_id):
    resp = client.post(f"/api/access/view-as/{target_id}", headers=admin_headers)
    assert resp.status_code == 200, resp.text
    return resp.json()["data"]


def _va_headers(data):
    return {"Authorization": f"Bearer {data['access_token']}"}


def test_view_as_sees_targets_access(client, db_session, admin_headers):
    target = make_user(db_session, "eng@example.com", role=Role.engineer)
    data = _start_view_as(client, admin_headers, target.id)
    assert data["user"]["id"] == target.id
    assert data["user"]["email"] == target.email
    assert data["user"]["access"] is not None

    resp = client.get("/api/users/me", headers=_va_headers(data))
    assert resp.status_code == 200, resp.text
    me = resp.json()["data"]
    assert me["id"] == target.id
    assert me["access"] == data["user"]["access"]


def test_view_as_write_refused(client, db_session, admin_headers):
    target = make_user(db_session, "eng2@example.com", role=Role.engineer)
    data = _start_view_as(client, admin_headers, target.id)
    headers = _va_headers(data)

    for method, url, kwargs in (
        ("post", "/api/access/view-as/end", {"json": {"target_id": target.id}}),
        ("put", f"/api/access/users/{target.id}/profile", {"json": {"profile_id": 1}}),
        ("patch", f"/api/users/{target.id}", {"json": {"full_name": "x"}}),
        ("delete", f"/api/access/profiles/1", {}),
    ):
        resp = getattr(client, method)(url, headers=headers, **kwargs)
        assert resp.status_code == 403, f"{method} {url}: {resp.text}"
        assert resp.json()["detail"] == "You can't change anything while viewing as someone else."


def test_view_as_expires(client, db_session, admin_headers):
    admin_id = client.get("/api/users/me", headers=admin_headers).json()["data"]["id"]
    target = make_user(db_session, "eng3@example.com", role=Role.engineer)
    token = _expired_view_as_token(admin_id, target.id)

    resp = client.get("/api/users/me", headers={"Authorization": f"Bearer {token}"})
    assert resp.status_code == 401


def test_view_as_cannot_chain(client, db_session, admin_headers):
    target = make_user(db_session, "eng4@example.com", role=Role.engineer)
    other = make_user(db_session, "eng5@example.com", role=Role.engineer)
    data = _start_view_as(client, admin_headers, target.id)

    resp = client.post(f"/api/access/view-as/{other.id}", headers=_va_headers(data))
    assert resp.status_code == 403
    assert resp.json()["detail"] == "You can't change anything while viewing as someone else."


def test_view_as_audited_start_and_end(client, db_session, admin_headers):
    target = make_user(db_session, "eng6@example.com", role=Role.engineer)
    _start_view_as(client, admin_headers, target.id)

    resp = client.post(
        "/api/access/view-as/end", json={"target_id": target.id}, headers=admin_headers
    )
    assert resp.status_code == 200, resp.text

    rows = db_session.query(AuditLog).filter(AuditLog.entity_id == target.id).order_by(AuditLog.id).all()
    actions = [r.action for r in rows]
    assert "view_as_start" in actions
    assert "view_as_end" in actions

    hist = client.get(
        "/api/access/history", params={"kind": "view_as"}, headers=admin_headers
    )
    assert hist.status_code == 200, hist.text
    kinds = {row["kind"] for row in hist.json()["data"]}
    assert kinds == {"view_as"}
    actions_seen = {row["action"] for row in hist.json()["data"]}
    assert {"view_as_start", "view_as_end"} <= actions_seen


def test_non_admin_cannot_view_as(client, db_session, engineer_headers):
    target = make_user(db_session, "eng7@example.com", role=Role.engineer)
    resp = client.post(f"/api/access/view-as/{target.id}", headers=engineer_headers)
    assert resp.status_code == 403


def test_view_as_self_refused(client, db_session, admin_headers):
    admin_id = client.get("/api/users/me", headers=admin_headers).json()["data"]["id"]
    resp = client.post(f"/api/access/view-as/{admin_id}", headers=admin_headers)
    assert resp.status_code == 400


def test_view_as_inactive_user_refused(client, db_session, admin_headers):
    target = make_user(db_session, "eng8@example.com", role=Role.engineer, status=UserStatus.disabled)
    resp = client.post(f"/api/access/view-as/{target.id}", headers=admin_headers)
    assert resp.status_code == 400


def test_view_as_viewer_losing_admin_manage_invalidates_session(client, db_session, admin_headers):
    """If the administrator's own account is disabled mid-session, the view-as token
    (still only readable, since GET) must not keep working either."""
    admin_id = client.get("/api/users/me", headers=admin_headers).json()["data"]["id"]
    target = make_user(db_session, "eng9@example.com", role=Role.engineer)
    data = _start_view_as(client, admin_headers, target.id)

    viewer = db_session.get(User, admin_id)
    viewer.status = UserStatus.disabled
    db_session.commit()

    resp = client.get("/api/users/me", headers=_va_headers(data))
    assert resp.status_code == 401


def test_view_as_viewer_moved_off_admin_manage_invalidates_session(client, db_session, admin_headers):
    """Not just a disabled viewer (above) -- moving the administrator to a profile
    without admin: manage (e.g. demoted to "Engineer") must also invalidate an
    in-flight view-as token, exercising the `has()` branch rather than the
    status/existence branch."""
    admin_id = client.get("/api/users/me", headers=admin_headers).json()["data"]["id"]
    target = make_user(db_session, "eng10@example.com", role=Role.engineer)
    data = _start_view_as(client, admin_headers, target.id)

    engineer_profile = db_session.query(AccessProfile).filter(AccessProfile.name == "Engineer").one()
    viewer = db_session.get(User, admin_id)
    viewer.profile_id = engineer_profile.id
    db_session.commit()

    resp = client.get("/api/users/me", headers=_va_headers(data))
    assert resp.status_code == 401


def test_view_as_audit_actor_and_detail_shape(client, db_session, admin_headers):
    """The audit rows for both start and end must record the administrator as
    actor_id (never the target) and a {"before", "after"} detail shape."""
    admin_id = client.get("/api/users/me", headers=admin_headers).json()["data"]["id"]
    target = make_user(db_session, "eng11@example.com", role=Role.engineer)
    _start_view_as(client, admin_headers, target.id)
    resp = client.post(
        "/api/access/view-as/end", json={"target_id": target.id}, headers=admin_headers
    )
    assert resp.status_code == 200, resp.text

    rows = {
        r.action: r
        for r in db_session.query(AuditLog)
        .filter(AuditLog.entity_id == target.id, AuditLog.action.in_(("view_as_start", "view_as_end")))
        .all()
    }
    assert set(rows) == {"view_as_start", "view_as_end"}
    for row in rows.values():
        assert row.actor_id == admin_id
        detail = json.loads(row.detail)
        assert set(detail) == {"before", "after"}
        assert detail["before"] is None
        assert detail["after"] == {"target_id": target.id, "target_name": target.full_name}
