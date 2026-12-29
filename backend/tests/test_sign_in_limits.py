"""Guessing passwords (app.limiter), and sign-ins that end when the password changes (app.deps)."""

import pytest
from starlette.requests import Request

from app.config import get_settings
from app.limiter import client_ip, limiter
from app.models import Role, User
from app.security import create_access_token, create_device_token, create_view_as_token, decode_token, device_id
from tests.conftest import login, make_user

PASSWORD = "correct-horse-battery"
LOGIN = "/api/auth/login"
CHANGE = "/api/users/me/change-password"


@pytest.fixture()
def behind_proxy(monkeypatch):
    monkeypatch.setattr(get_settings(), "environment", "prod")


@pytest.fixture()
def limits(behind_proxy, monkeypatch):
    """The limits as they run, each test with none used."""
    limiter.reset()
    monkeypatch.setattr(limiter, "enabled", True)
    yield
    limiter.reset()


def key(*lines: str, peer: str = "192.0.2.1") -> str:
    headers = [(b"x-forwarded-for", line.encode()) for line in lines]
    return client_ip(Request({"type": "http", "headers": headers, "client": (peer, 1)}))


def bearer(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


def guess(client, email: str, address: str, password: str = "wrong"):
    # the device cookie is Secure, which this client's http:// would not send back: tests name it
    return client.post(LOGIN, json={"email": email, "password": password}, headers={"X-Forwarded-For": address})


# ---------- whose request it is ----------


@pytest.mark.parametrize(("lines", "expected"), [
    (("203.0.113.7",), "203.0.113.7"),
    (("192.0.2.66, 203.0.113.7",), "203.0.113.7"),
    (("192.0.2.66", "203.0.113.7"), "203.0.113.7"),  # the proxy added a line of its own
    (("192.0.2.66, 203.0.113.7:51234",), "203.0.113.7"),  # Azure App Service adds the port
    (("[2001:db8:1:2:3:4:5:6]:51234",), "2001:db8:1:2::/64"),
    (("2001:db8:1:2:aaaa::1",), "2001:db8:1:2::/64"),
    (("::ffff:203.0.113.7",), "203.0.113.7"),
    (("unknown",), "unknown"),
    (("192.0.2.66, ",), "192.0.2.1"),
    ((), "192.0.2.1"),
])
def test_the_last_address_counts_and_an_ipv6_network_is_one_visitor(behind_proxy, lines, expected):
    assert key(*lines) == expected


def test_the_header_is_not_believed_without_a_proxy():
    assert key("203.0.113.7") == "192.0.2.1"


# ---------- wrong passwords ----------


def test_an_account_takes_ten_wrong_passwords_from_any_addresses(client, db_session, limits):
    make_user(db_session, "ana@example.com")
    make_user(db_session, "ben@example.com")
    for n in range(10):
        assert guess(client, "ana@example.com", f"198.51.100.{n}").status_code == 401
        assert guess(client, "nobody@example.com", f"198.51.100.{n}").status_code == 401
    for email in ("ana@example.com", "ANA@example.com", "nobody@example.com"):  # known or not, the same answer
        assert guess(client, email, "198.51.100.99").status_code == 429
    assert guess(client, "ana@example.com", "198.51.100.99", PASSWORD).status_code == 429
    assert guess(client, "ben@example.com", "198.51.100.99", PASSWORD).status_code == 200


def test_a_stranger_cannot_keep_somebody_out_of_a_browser_they_use(client, db_session, limits):
    ana = make_user(db_session, "ana@example.com")
    first = guess(client, "ana@example.com", "203.0.113.7", PASSWORD)
    cookie = first.headers["set-cookie"]
    assert "svcland_device=" in cookie and "HttpOnly" in cookie and "Secure" in cookie and "SameSite=strict" in cookie
    for n in range(11):
        guess(client, "ana@example.com", f"198.51.100.{n}")
    assert guess(client, "ana@example.com", "198.51.100.99", PASSWORD).status_code == 429

    client.cookies.set("svcland_device", first.cookies["svcland_device"])
    assert guess(client, "ana@example.com", "203.0.113.7", PASSWORD).status_code == 200
    for n in range(10):  # that browser has a count too
        assert guess(client, "ana@example.com", f"203.0.113.{n}").status_code == 401
    assert guess(client, "ana@example.com", "203.0.113.99", PASSWORD).status_code == 429

    ben = make_user(db_session, "ben@example.com")
    assert device_id(create_device_token(ana.id), ben.id) == ""  # another person's browser is nobody's


def test_a_device_token_does_not_sign_anybody_in(client, db_session):
    user = make_user(db_session, "ana@example.com")
    assert client.get("/api/users/me", headers=bearer(create_device_token(user.id))).status_code == 401
    assert device_id(login(client, "ana@example.com"), user.id) == ""


def test_right_passwords_are_not_counted(client, db_session, limits):
    make_user(db_session, "ana@example.com")
    for n in range(12):
        assert guess(client, "ana@example.com", f"198.51.100.{n}", PASSWORD).status_code == 200


def test_the_current_password_cannot_be_guessed_with_a_stolen_sign_in(client, db_session, engineer_headers, limits):
    for expected in (*[403] * 10, 429):
        resp = client.post(CHANGE, json={"current_password": "wrong", "new_password": "x" * 12}, headers=engineer_headers)
        assert resp.status_code == expected
    # signing in is counted by itself
    assert guess(client, "eng@example.com", "198.51.100.1", PASSWORD).status_code == 200


@pytest.mark.parametrize("email", ["ana@example.com", "nobody@example.com"])
def test_a_very_long_password_is_refused_alike_for_any_account(client, db_session, email):
    make_user(db_session, "ana@example.com")
    assert client.post(LOGIN, json={"email": email, "password": "x" * 5000}).status_code == 422
    assert client.post(LOGIN, json={"email": email, "password": "wrong" * 200}).status_code == 401


# ---------- sign-ins end with the password ----------


def _me(client, token: str) -> int:
    return client.get("/api/users/me", headers=bearer(token)).status_code


def test_changing_the_password_keeps_only_this_browser_signed_in(client, db_session):
    make_user(db_session, "ana@example.com")
    here, elsewhere = login(client, "ana@example.com"), login(client, "ana@example.com")
    resp = client.post(CHANGE, json={"current_password": PASSWORD, "new_password": "a-new-secret-12"}, headers=bearer(here))
    assert resp.status_code == 200, resp.text
    assert (_me(client, resp.json()["data"]["access_token"]), _me(client, here), _me(client, elsewhere)) == (200, 401, 401)
    assert _me(client, login(client, "ana@example.com", "a-new-secret-12")) == 200


def test_a_reset_ends_the_sign_ins_of_that_person_only(client, db_session, admin_headers):
    ana = make_user(db_session, "ana@example.com")
    token = login(client, "ana@example.com")
    temp = client.post(f"/api/users/{ana.id}/reset-password", headers=admin_headers).json()["data"]["temp_password"]
    assert _me(client, token) == 401
    assert _me(client, login(client, "ana@example.com", temp)) == 200
    assert client.get("/api/users/me", headers=admin_headers).status_code == 200


def test_a_sign_in_from_before_there_were_versions_lasts_until_the_password_changes(client, db_session):
    import jwt

    user = make_user(db_session, "ana@example.com")
    payload = decode_token(create_access_token(user.id, user.role.value))
    del payload["ver"]
    old = jwt.encode(payload, get_settings().secret_key, algorithm="HS256")
    assert _me(client, old) == 200
    db_session.get(User, user.id).token_version = 1
    db_session.commit()
    assert _me(client, old) == 401


def test_view_as_ends_with_the_viewers_password_and_not_the_targets(client, db_session):
    head, ana = make_user(db_session, "head@example.com", role=Role.admin), make_user(db_session, "ana@example.com")
    token = create_view_as_token(head.id, ana.id, head.token_version)
    ana.token_version = 1
    db_session.commit()
    assert _me(client, token) == 200
    head.token_version = 1
    db_session.commit()
    assert _me(client, token) == 401
