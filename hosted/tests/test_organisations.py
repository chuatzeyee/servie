"""Registering an organisation, adding people by e-mail, and leaving."""

from __future__ import annotations

import secrets

import pytest

from app.models import Role, User, UserStatus
from harness.client import FunctionClient
from harness.stack import Organisation, _made, owner, token_of
from tests.conftest import login, make_user

OFFICER = {"name": "Data protection officer", "email": "dpo@example.com"}
DECLARED = {"in_singapore": True, "terms": "servie-1", "dpa": "servie-1", "officer": OFFICER}


@pytest.fixture()
def founder():
    """A listed address: who may register, and has registered nothing yet."""
    email = f"founder-{secrets.token_hex(6)}@example.com"
    owner().execute("insert into servie.registrants (email) values (%s)", (email,))
    owner().execute("update servie.platform set organisations_per_day = 100000")
    yield email
    owner().execute("delete from servie.registrants where email = %s", (email,))


def bearer(email: str, **options) -> dict[str, str]:
    return {"Authorization": f"Bearer {token_of(email, **options)}"}


def body(**changes) -> dict:
    return {"name": "Northwind", "address": f"t-{secrets.token_hex(8)}", "declaration": DECLARED, **changes}


def register(client, email, **changes):
    answer = client.post("/api/organisations", json=body(**changes), headers=bearer(email))
    if answer.status_code == 201:
        address = answer.json()["data"]["address"]
        _made.append(owner().execute("select org_id::text from servie.addresses where address = %s", (address,)).fetchone()[0])
    return answer


def test_only_listed_addresses_may_register_at_first(client, founder):
    assert owner().execute("select listed_only from servie.platform").fetchone() == (True,)
    stranger = client.get("/api/organisations", headers=bearer("stranger@example.com")).json()["data"]
    assert (stranger["may_register"], stranger["organisations"]) == (False, [])
    assert register(client, "stranger@example.com").status_code == 403
    assert client.get("/api/organisations", headers=bearer(founder)).json()["data"]["may_register"] is True
    assert client.get("/api/organisations").status_code == 401


def test_whoever_registers_is_its_administrator_and_it_starts_like_a_new_installation(client, founder):
    made = register(client, founder, timezone="Asia/Tokyo")
    assert made.status_code == 201, made.text
    address = made.json()["data"]["address"]
    mine = client.get("/api/organisations", headers=bearer(founder)).json()["data"]
    assert mine["organisations"] == [{"address": address, "name": "Northwind", "joined": True}]

    there = {**bearer(founder), "X-Servie-Org": address}
    me = client.get("/api/users/me", headers=there).json()["data"]
    assert (me["email"], me["status"], me["access"]["admin"]["level"]) == (founder, "active", "manage")
    settings = client.get("/api/settings", headers=there).json()["data"]
    assert (settings["org_name"], settings["timezone"]) == ("Northwind", "Asia/Tokyo")
    assert client.get("/api/profile", headers={"X-Servie-Org": address}).json()["data"]["name"] == "Northwind"
    row = owner().execute("select officer_name, officer_email, terms_version from servie.organisations o "
                          "join servie.addresses a on a.org_id = o.id where a.address = %s", (address,)).fetchone()
    assert row == ("Data protection officer", "dpo@example.com", "servie-1")


def test_an_organisation_starts_with_the_rows_of_a_new_installation(client, db_session):
    """servie.seed_organisation() against the self-hosted server's own start, table by table."""
    from sqlalchemy import select

    from app.db import Base
    from emit_seed import fresh_rows

    for table, rows in fresh_rows().items():
        t = Base.metadata.tables[table]
        plain = [c for c in t.columns if c.name != "id" and c.name != "profile_id"]
        ours = [dict(r._mapping) for r in db_session.execute(select(*plain).select_from(t))]
        theirs = [{c.key: row[c.key] for c in plain} for row in rows]
        key = lambda row: sorted((k, str(v)) for k, v in row.items() if row.get("key") != "default_profile_id" or k != "value")  # noqa: E731
        assert sorted(map(key, ours)) == sorted(map(key, theirs)), table


@pytest.mark.parametrize(("address", "reason"), [
    ("ab", "shape"), ("a" * 33, "shape"), ("Northwind", "shape"), ("-north", "shape"), ("north--wind", "shape"), ("north_wind", "shape"),
    ("admin", "reserved"), ("adm1n", "reserved"), ("log-in", "reserved"), ("www2", "reserved"), ("my-servie", "reserved"), ("serv1e", "reserved"),
])
def test_addresses_that_cannot_be_had(client, founder, address, reason):
    answer = client.get(f"/api/organisations/addresses/{address}", headers=bearer(founder)).json()["data"]
    assert (answer["available"], answer["reason"]) == (False, reason)
    assert register(client, founder, address=address).status_code == 422


def test_an_address_and_its_look_alikes_are_taken_once(client, founder):
    word = f"morn{secrets.token_hex(5)}".replace("1", "2").replace("0", "3")
    assert client.get(f"/api/organisations/addresses/{word}", headers=bearer(founder)).json()["data"]["available"] is True
    assert register(client, founder, address=word).status_code == 201
    for taken in (word, word.replace("rn", "m"), f"{word[:4]}-{word[4:]}"):
        assert client.get(f"/api/organisations/addresses/{taken}", headers=bearer(founder)).json()["data"]["reason"] == "taken"
        assert register(client, founder, address=taken).status_code == 409
    assert client.get(f"/api/organisations/addresses/{word}").status_code == 401


@pytest.mark.parametrize("change", [
    {"declaration": {**DECLARED, "in_singapore": False}}, {"declaration": {**DECLARED, "officer": {"name": "", "email": "a@example.com"}}},
    {"declaration": {**DECLARED, "officer": {"name": "A", "email": "nobody"}}}, {"declaration": None}, {"name": " "}, {"name": "Two\nlines"},
    {"name": "Turned \u202ename"}, {"timezone": "Mars/Olympus"}, {"extra": 1},
])
def test_a_registration_that_is_not_whole(client, founder, change):
    assert register(client, founder, **change).status_code == 422


def test_terms_that_have_changed_since(client, founder):
    assert register(client, founder, declaration={**DECLARED, "terms": "servie-0"}).status_code == 409


def test_one_account_registers_three_at_most(client, founder):
    assert [register(client, founder).status_code for _ in range(4)] == [201, 201, 201, 403]


def test_an_address_that_google_has_not_verified_registers_nothing(client, founder):
    unverified = f"un{founder}"
    owner().execute("insert into servie.registrants (email) values (%s)", (unverified,))
    assert register(client, unverified).status_code == 201  # the account is made by its first sign-in
    answer = client.post("/api/organisations", json=body(), headers=bearer(unverified, name="Again", verified=False))
    assert (answer.status_code, answer.json()["detail"]) == (403, "Google has not verified the address of this account")
    owner().execute("delete from servie.registrants where email = %s", (unverified,))


# ---------- people ----------


def add(client, headers, *people):
    return client.post("/api/organisations/people", json={"people": list(people)}, headers=headers)


def test_people_are_added_by_e_mail_and_join_when_they_sign_in(client, db_session, admin_headers):
    added = add(client, admin_headers, {"email": "Bo@Example.com", "full_name": "Bo Lim"}, {"email": "cy@example.com", "full_name": "Cy", "title": "Lead"})
    assert added.status_code == 201, added.text
    assert [(p["email"], p["status"], p["title"]) for p in added.json()["data"]] == [("bo@example.com", "active", ""), ("cy@example.com", "active", "Lead")]
    waiting = client.get("/api/organisations", headers=bearer("bo@example.com")).json()["data"]["organisations"]
    assert [o["joined"] for o in waiting if o["address"] == client.organisation.address] == [False]
    me = client.get("/api/users/me", headers={"Authorization": f"Bearer {login(client, 'bo@example.com')}"}).json()["data"]
    assert (me["full_name"], me["access"]["tasks"]["level"], me["access"]["admin"]["level"]) == ("Bo Lim", "edit", "hidden")
    waiting = client.get("/api/organisations", headers=bearer("bo@example.com")).json()["data"]["organisations"]
    assert [o["joined"] for o in waiting if o["address"] == client.organisation.address] == [True]


def test_a_list_is_added_whole_or_not_at_all(client, db_session, admin_headers):
    person = {"email": "bo@example.com", "full_name": "Bo"}
    before = db_session.query(User).count()
    assert add(client, admin_headers, person, person).status_code == 422
    assert add(client, admin_headers, person, {"email": "head@example.com", "full_name": "Again"}).status_code == 409
    assert add(client, admin_headers, person, {**person, "email": "cy@example.com", "profile_id": 0}).status_code == 422
    assert add(client, admin_headers).status_code == 422
    db_session.add_all(User(email=f"{n}@example.com", full_name="x", password_hash="") for n in range(200))
    db_session.commit()
    assert add(client, admin_headers, person).status_code == 409
    assert db_session.query(User).count() == before + 200


def test_only_an_administrator_adds_people(client, manager_headers):
    assert add(client, manager_headers, {"email": "bo@example.com", "full_name": "Bo"}).status_code == 403


def test_leaving(client, db_session, admin_headers):
    alone = client.post("/api/organisations/leave", headers=admin_headers)
    assert (alone.status_code, "only one" in alone.json()["detail"]) == (409, True)
    make_user(db_session, "bo@example.com", role=Role.engineer)
    bo = {"Authorization": f"Bearer {login(client, 'bo@example.com')}"}
    assert client.post("/api/organisations/leave", headers=bo).status_code == 200
    assert client.get("/api/users/me", headers=bo).status_code == 401
    db_session.expire_all()
    left = db_session.query(User).filter_by(email="bo@example.com").one()
    assert left.status == UserStatus.disabled
    make_user(db_session, "second@example.com", role=Role.admin)
    client.get("/api/users/me", headers=bearer("second@example.com"))  # one who has never signed in is not enough
    assert client.post("/api/organisations/leave", headers=admin_headers).status_code == 200


def test_the_public_pages_need_an_organisation_that_exists(client):
    for address in ("no-such-place", "x" * 500):
        assert client.get("/api/profile", headers={"X-Servie-Org": address}).status_code == 404
    with FunctionClient(Organisation()) as other:
        assert other.get("/api/profile", params={"org": client.organisation.address}).status_code == 200
