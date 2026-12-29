from app.models import Role, UserStatus
from tests.conftest import auth_headers, login, make_user


def test_register_wrong_domain_rejected(client, admin_headers):
    client.patch("/api/settings", json={"email_domains": ["example.com"]}, headers=admin_headers)
    resp = client.post(
        "/api/auth/register",
        json={
            "email": "someone@example.org",
            "password": "long-enough-pass",
            "full_name": "Some One",
        },
    )
    assert resp.status_code == 400
    assert "@example.com" in resp.json()["detail"]


def test_register_creates_pending(client, admin_headers):
    resp = client.post(
        "/api/auth/register",
        json={
            "email": "omar@example.com",
            "password": "long-enough-pass",
            "full_name": "Omar",
        },
    )
    assert resp.status_code == 201
    assert resp.json()["data"]["status"] == "pending"


def test_register_duplicate_email_conflict(client, admin_headers):
    body = {
        "email": "ken@example.com",
        "password": "long-enough-pass",
        "full_name": "Ken",
    }
    assert client.post("/api/auth/register", json=body).status_code == 201
    assert client.post("/api/auth/register", json=body).status_code == 409


def test_pending_user_cannot_login(client, admin_headers):
    client.post(
        "/api/auth/register",
        json={
            "email": "nina@example.com",
            "password": "long-enough-pass",
            "full_name": "Nina",
        },
    )
    resp = client.post(
        "/api/auth/login", json={"email": "nina@example.com", "password": "long-enough-pass"}
    )
    assert resp.status_code == 403
    assert "pending" in resp.json()["detail"].lower()


def test_login_wrong_password_rejected(client, db_session):
    make_user(db_session, "felix@example.com")
    resp = client.post(
        "/api/auth/login", json={"email": "felix@example.com", "password": "wrong-password-x"}
    )
    assert resp.status_code == 401


def test_login_active_user_gets_token_and_me_works(client, db_session):
    make_user(db_session, "hugo@example.com")
    token = login(client, "hugo@example.com")
    resp = client.get("/api/users/me", headers={"Authorization": f"Bearer {token}"})
    assert resp.status_code == 200
    assert resp.json()["data"]["email"] == "hugo@example.com"


def test_disabled_user_cannot_login(client, db_session):
    make_user(db_session, "left@example.com", status=UserStatus.disabled)
    resp = client.post(
        "/api/auth/login", json={"email": "left@example.com", "password": "correct-horse-battery"}
    )
    assert resp.status_code == 403


def test_no_token_unauthorized(client):
    assert client.get("/api/users/me").status_code == 401


def test_garbage_token_unauthorized(client):
    resp = client.get("/api/users/me", headers={"Authorization": "Bearer not.a.jwt"})
    assert resp.status_code == 401


def test_admin_approves_pending_user(client, db_session, admin_headers):
    client.post(
        "/api/auth/register",
        json={
            "email": "marco@example.com",
            "password": "long-enough-pass",
            "full_name": "Marco",
        },
    )
    users = client.get("/api/users?status_filter=pending", headers=admin_headers).json()["data"]
    assert len(users) == 1
    uid = users[0]["id"]
    resp = client.post(f"/api/users/{uid}/approve", json={}, headers=admin_headers)
    assert resp.status_code == 200
    assert resp.json()["data"]["status"] == "active"
    assert login(client, "marco@example.com", "long-enough-pass")


def test_engineer_cannot_approve(client, db_session, engineer_headers):
    client.post(
        "/api/auth/register",
        json={
            "email": "new@example.com",
            "password": "long-enough-pass",
            "full_name": "New",
        },
    )
    users_resp = client.get("/api/users?status_filter=pending", headers=engineer_headers)
    # engineers don't see pending users
    assert users_resp.json()["data"] == []
    resp = client.post("/api/users/999/approve", json={}, headers=engineer_headers)
    assert resp.status_code == 403


def test_admin_cannot_disable_self(client, db_session, admin_headers):
    me = client.get("/api/users/me", headers=admin_headers).json()["data"]
    resp = client.post(f"/api/users/{me['id']}/disable", headers=admin_headers)
    assert resp.status_code == 400


def test_short_password_rejected(client):
    resp = client.post(
        "/api/auth/register",
        json={"email": "x@example.com", "password": "short", "full_name": "X"},
    )
    assert resp.status_code == 422
