"""Who gets in: a verified Google account that is in the organisation, and what each other sign-in is told."""

from __future__ import annotations

import json
import time

import httpx
import jwt
import psycopg
import pytest
from cryptography.hazmat.primitives.asymmetric import ec

from app.models import AppSetting, Role, User, UserStatus
from harness.client import FunctionClient
from harness.stack import ENV, GATEWAY, Organisation, owner, token_of
from tests.conftest import make_user

ISSUER = "http://127.0.0.1:9000/auth/v1"


def fresh(email: str, **options) -> str:
    """A sign-in of its own, that a test may spoil."""
    return httpx.post(f"{GATEWAY}/auth/v1/stand-in", json={"email": email, **options}).json()["access_token"]


def claims(token: str) -> dict:
    return jwt.decode(token, options={"verify_signature": False})


def me(client, token: str | None, **headers):
    sent = {"Authorization": f"Bearer {token}"} if token is not None else {}
    return client.get("/api/users/me", headers={**sent, **headers})


def refused(response) -> tuple[int, str]:
    return response.status_code, response.json()["detail"]


INVALID = (401, "Invalid or expired token")
OUTSIDE = (403, "This account is not in that organisation")


@pytest.fixture()
def ada(client, db_session):
    return make_user(db_session, "ada@example.com", role=Role.admin)


def test_no_token(client, ada):
    assert refused(me(client, None)) == (401, "Not authenticated")
    assert refused(client.get("/api/users/me", headers={"Authorization": "Basic abc"})) == (401, "Not authenticated")


def test_tokens_that_were_not_signed_by_the_project(client, ada):
    good = token_of("ada@example.com")
    body = claims(good)
    head = jwt.get_unverified_header(good)
    keys = httpx.get(f"{GATEWAY}/auth/v1/.well-known/jwks.json").text
    stranger = ec.generate_private_key(ec.SECP256R1())
    for forged in (
        "x", "a.b.c", good[:-4] + "AAAA",
        jwt.encode(body, stranger, algorithm="ES256", headers={"kid": head["kid"]}),
        jwt.encode(body, "", algorithm="none"),
        jwt.encode(body, keys, algorithm="HS256", headers={"kid": head["kid"]}),  # the public key as a secret
        # the function's own key signs "View as" sessions, not sign-ins
        jwt.encode(body, ENV["SIGNING_KEY"], algorithm="HS256"),
    ):
        assert refused(me(client, forged)) == INVALID, forged[:20]


def test_a_session_that_was_signed_out_or_an_account_that_was_banned(client, ada):
    token = fresh("ada@example.com")
    assert me(client, token).status_code == 200
    httpx.post(f"{GATEWAY}/auth/v1/logout", headers={"Authorization": f"Bearer {token}"}).raise_for_status()
    assert refused(me(client, token)) == INVALID

    make_user_email = f"banned-{time.monotonic_ns()}@example.com"
    owner().execute("insert into servie.users (org_id, email, full_name, status) values (%s, %s, 'B', 'active')", (client.organisation.id, make_user_email))
    token = fresh(make_user_email)
    assert me(client, token).status_code == 200
    owner().execute("update auth.users set banned_until = now() + interval '1 day' where id = %s", (claims(token)["sub"],))
    assert refused(me(client, token)) == INVALID


def test_a_session_lasts_as_long_as_the_organisation_says(client, db_session, ada):
    token = fresh("ada@example.com")
    owner().execute("update auth.sessions set created_at = now() - interval '11 hours' where id = %s", (claims(token)["session_id"],))
    assert me(client, token).status_code == 200  # 12 hours, unless it says otherwise
    db_session.add(AppSetting(key="session_hours", value="10"))
    db_session.commit()
    assert refused(me(client, token)) == INVALID


def test_the_first_sign_in_joins_by_the_address_that_google_verified(client, db_session, ada):
    held = lambda: owner().execute("select count(*) from servie.memberships where org_id = %s", (client.organisation.id,)).fetchone()[0]  # noqa: E731
    name = f"new-{time.monotonic_ns()}@example.com"
    make_user(db_session, name)
    assert refused(me(client, fresh(name, verified=False))) == OUTSIDE
    assert held() == 0
    token = fresh(name)
    assert me(client, token).json()["data"]["email"] == name
    assert me(client, token).status_code == 200
    assert held() == 1


def test_the_address_in_the_token_and_in_the_account_counts_for_nothing(client, ada):
    """The person can change both; only what Google says of the account is believed."""
    token = fresh(f"mallory-{time.monotonic_ns()}@example.com")
    account = claims(token)["sub"]
    owner().execute("update auth.users set email = %s, raw_user_meta_data = %s where id = %s",
                    (f"{account}.ada@example.com", json.dumps({"email": "ada@example.com", "email_verified": True}), account))
    assert refused(me(client, token)) == OUTSIDE


def test_a_second_identity_ends_the_account_s_access(client, ada):
    token = fresh("ada@example.com")
    assert me(client, token).status_code == 200
    account = claims(token)["sub"]
    owner().execute("insert into auth.identities (provider_id, user_id, identity_data, provider) values (%s, %s, '{}', 'email')", (account, account))
    try:
        assert refused(me(client, token)) == (401, "Sign in with Google to continue")
    finally:
        owner().execute("delete from auth.identities where user_id = %s and provider = 'email'", (account,))


def held_by(client, email: str) -> int:
    return owner().execute("select count(*) from servie.memberships m join servie.users u on u.org_id = m.org_id and u.id = m.user_id "
                           "where u.org_id = %s and u.email = %s", (client.organisation.id, email)).fetchone()[0]


def test_somebody_who_was_disabled_or_waits_does_not_get_in(client, db_session, ada):
    bo = make_user(db_session, "bo@example.com")
    assert me(client, token_of("bo@example.com")).status_code == 200
    bo.status = UserStatus.disabled
    db_session.commit()
    assert refused(me(client, token_of("bo@example.com"))) == (401, "Account not active")
    make_user(db_session, "cy@example.com", status=UserStatus.pending)
    assert refused(me(client, token_of("cy@example.com"))) == (401, "Account not active")
    assert held_by(client, "cy@example.com") == 0


def test_an_organisation_is_reached_by_membership_and_not_by_its_address(client, ada):
    token = token_of("ada@example.com")
    other = Organisation()
    # the same words for one that is not hers and one that is not
    assert refused(me(client, token, **{"X-Servie-Org": other.address})) == OUTSIDE
    assert refused(me(client, token, **{"X-Servie-Org": "no-such-place"})) == OUTSIDE
    assert refused(me(client, token, **{"X-Servie-Org": "' or true --"})) == OUTSIDE


def test_one_account_in_two_organisations_is_two_people(client, db_session, ada, engine):
    second = Organisation()
    second.seed()
    owner().execute("insert into servie.users (org_id, email, full_name, role, status) values (%s, 'ada@example.com', 'Other Ada', 'engineer', 'active')", (second.id,))
    token = token_of("ada@example.com")
    here = me(client, token).json()["data"]
    there = me(client, token, **{"X-Servie-Org": second.address}).json()["data"]
    assert (here["full_name"], here["access"]["admin"]["level"]) == ("Ada", "manage")
    assert (there["full_name"], there["access"]["admin"]["level"]) == ("Other Ada", "hidden")
    with FunctionClient(second) as elsewhere:
        assert refused(elsewhere.get("/api/settings", headers={"Authorization": f"Bearer {token}"})) == (403, "You don't have access to this. Ask an administrator")


def view_as(token: str, organisation: Organisation, viewer: User, target: User, **changes) -> str:
    """As POST /api/access/view-as makes it (shared/token.ts)."""
    held = claims(token)
    now = int(time.time())
    body = {"iss": "servie", "sub": held["sub"], "session_id": held["session_id"], "org": organisation.id,
            "va": viewer.id, "target": target.id, "iat": now, "exp": now + 1800}
    return jwt.encode({**body, **changes}, ENV["SIGNING_KEY"], algorithm="HS256")


def test_viewing_as_somebody_shows_their_access_and_changes_nothing(client, db_session, ada):
    bo = make_user(db_session, "bo@example.com")
    token = token_of("ada@example.com")
    looking = view_as(token, client.organisation, ada, bo)
    seen = me(client, looking).json()["data"]
    assert (seen["email"], seen["access"]["admin"]["level"]) == ("bo@example.com", "hidden")
    assert refused(client.post("/api/notifications/read-all", headers={"Authorization": f"Bearer {looking}"})) == (403, "You can't change anything while viewing as someone else.")

    assert refused(me(client, view_as(token, client.organisation, ada, bo, exp=int(time.time()) - 5))) == INVALID
    assert refused(me(client, view_as(token, client.organisation, bo, ada))) == INVALID  # not who signed in
    assert refused(me(client, view_as(token, Organisation(), ada, bo))) == INVALID  # begun elsewhere
    ada.role = Role.engineer
    db_session.commit()
    assert refused(me(client, looking)) == INVALID  # no administrator any more


def test_a_paused_service_says_until_when(client, ada):
    """In a transaction that is undone: the pause is one for the whole stack, and other tests run."""
    held = claims(token_of("ada@example.com"))
    with owner().transaction(force_rollback=True):
        owner().execute("update servie.platform set paused_until = '2099-02-01T00:00:00Z'")
        with pytest.raises(psycopg.Error, match="Servie is paused until 1 February 2099") as refusal:
            owner().execute("select servie.enter(%s, %s, %s)", (held["sub"], held["session_id"], client.organisation.address))
    assert refusal.value.sqlstate == "SV503"


def test_the_service_pauses_itself_at_its_ceiling(client):
    with owner().transaction(force_rollback=True):
        owner().execute("update servie.platform set calls_per_month = 1")
        owner().execute("select set_config('servie.org_id', %s, true)", (client.organisation.id,))
        for _ in range(600):  # about one call in fifty adds up
            owner().execute("select servie.count_call()")
        [until] = owner().execute("select paused_until from servie.platform").fetchone()
    assert until is not None and until.day == 1


def test_each_call_is_counted_for_its_organisation(client, ada):
    counted = lambda: owner().execute("select coalesce(sum(calls), 0) from servie.usage_days where org_id = %s", (client.organisation.id,)).fetchone()[0]  # noqa: E731
    for _ in range(3):
        me(client, token_of("ada@example.com"))
    client.get("/api/profile")
    assert counted() == 4
