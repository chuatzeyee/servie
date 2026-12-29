"""Somebody always manages Admin: whatever is asked, and also when two ask it at the same moment."""

from __future__ import annotations

import pytest
from fastapi import HTTPException

from app.access import Level, assert_admin_remains, has
from app.models import AccessProfile, AuditLog, ProfileGrant, Role, User, UserOverride, UserStatus
from harness.stack import token_of
from races import together
from tests.conftest import make_user

ANN, BO = "ann@example.com", "bo@example.com"


@pytest.fixture()
def two(client, db_session):
    """Two administrators, who have both signed in."""
    pair = make_user(db_session, ANN, role=Role.admin), make_user(db_session, BO, role=Role.admin)
    for person in pair:
        assert client.get("/api/users/me", headers=signed_in(person.email)).status_code == 200
    return pair


def signed_in(email: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token_of(email)}"}


@pytest.fixture()
def at_once(client):
    """Sends (e-mail, method, path, body) one after the other while all wait for the organisation's lock on
    access (shared/access.ts), and gives the answers in that order. One that does not wait fails the test."""
    def send(*requests):
        asked = [lambda r=r: client.request(r[1], r[2], headers=signed_in(r[0]), **({} if r[3] is None else {"json": r[3]})) for r in requests]
        return together("select pg_advisory_xact_lock(hashtextextended('servie access ' || %s, 0))", (client.organisation.id,), *asked)

    return send


def administrators(db) -> list[str]:
    db.expire_all()
    return [u.email for u in db.query(User).filter_by(status=UserStatus.active) if has(db, u, "admin", Level.manage)]


def profile(db, name: str) -> int:
    return db.query(AccessProfile).filter_by(name=name).one().id


@pytest.mark.parametrize("what", ["profile", "override", "disable", "delete", "leave", "leave and disable", "leave and delete"])
def test_two_at_the_same_moment(client, db_session, two, at_once, what):
    ann, bo = two
    engineer = profile(db_session, "Engineer")
    against = {
        "profile": lambda by, other: (by.email, "PUT", f"/api/access/users/{other.id}/profile", {"profile_id": engineer}),
        "override": lambda by, other: (by.email, "PUT", f"/api/access/users/{other.id}/overrides", {"overrides": {"admin": {"level": "hidden"}}}),
        "disable": lambda by, other: (by.email, "POST", f"/api/users/{other.id}/disable", None),
        "delete": lambda by, other: (by.email, "DELETE", f"/api/users/{other.id}", None),
        "leave": lambda by, _other: (by.email, "POST", "/api/organisations/leave", None),
    }
    first, _, second = what.partition(" and ")
    # each removes the other; or one leaves while the one who stays is the only one left to remove them
    requests = [against[first](ann, bo), against[second or first](bo, ann)]
    answers = at_once(*requests)
    assert len(administrators(db_session)) >= 1
    if not second:
        assert [answer.status_code for answer in answers].count(200) == 1, [answer.text for answer in answers]


def test_leaving_while_the_other_is_demoted(client, db_session, two, at_once):
    """Cy demotes Bo while Ann leaves, and Cy leaves too."""
    ann, bo = two
    make_user(db_session, "cy@example.com", role=Role.admin)
    client.get("/api/users/me", headers=signed_in("cy@example.com"))
    at_once((ANN, "POST", "/api/organisations/leave", None), (BO, "POST", "/api/organisations/leave", None),
            ("cy@example.com", "POST", "/api/organisations/leave", None))
    assert len(administrators(db_session)) == 1


def test_a_shared_profile_that_loses_admin(client, db_session, two, at_once):
    head = profile(db_session, "Head")
    for person in two:
        person.profile_id = head
    db_session.commit()
    path, body = f"/api/access/profiles/{head}", {"grants": {"admin": {"level": "view"}}}
    assert [answer.status_code for answer in at_once((ANN, "PATCH", path, body), (BO, "PATCH", path, body))] == [409, 409]
    assert len(administrators(db_session)) == 2


def test_a_refused_change_is_undone(client, db_session, two):
    ann, bo = two
    bo.status = UserStatus.disabled
    db_session.commit()
    lines = db_session.query(AuditLog).count()
    engineer, headers = profile(db_session, "Engineer"), signed_in(ANN)
    for method, path, body in (
        ("PUT", f"/api/access/users/{ann.id}/profile", {"profile_id": engineer}),
        ("PUT", f"/api/access/users/{ann.id}/overrides", {"overrides": {"admin": {"level": "hidden"}}}),
        ("POST", "/api/organisations/leave", None),
    ):
        assert client.request(method, path, json=body, headers=headers).status_code == 409, path
    assert administrators(db_session) == [ANN]
    assert (db_session.query(UserOverride).count(), db_session.query(AuditLog).count()) == (0, lines)


def test_the_words_are_the_python_s(client, db_session, two):
    """The two ways to be refused, in the order in which the self-hosted server looks."""
    ann, bo = two
    path, body = f"/api/access/users/{ann.id}/overrides", {"overrides": {"admin": {"level": "view"}}}
    for status in (UserStatus.active, UserStatus.disabled):
        bo.status = status
        db_session.commit()
        said = client.put(path, json=body, headers=signed_in(ANN)).json()["detail"]
        db_session.add(UserOverride(user_id=ann.id, module="admin", level="view"))
        db_session.flush()
        with pytest.raises(HTTPException) as refusal:
            assert_admin_remains(db_session, ann)
        db_session.rollback()
        assert said == refusal.value.detail


def test_an_administrator_who_has_never_signed_in_is_not_enough_to_leave(client, db_session, admin_headers):
    """Their address may be wrong, and then nobody could ever get in."""
    make_user(db_session, "typo@example.com", role=Role.admin)
    assert client.post("/api/organisations/leave", headers=admin_headers).status_code == 409
    client.get("/api/users/me", headers=signed_in("typo@example.com"))
    assert client.post("/api/organisations/leave", headers=admin_headers).status_code == 200


def test_a_profile_deleted_while_somebody_is_given_it(client, db_session, two, at_once):
    ann, _ = two
    spare = AccessProfile(name="Spare")
    db_session.add(spare)
    db_session.flush()
    db_session.add(ProfileGrant(profile_id=spare.id, module="tasks", level="view", scope="own"))
    db_session.commit()
    spare_id, person = spare.id, make_user(db_session, "cy@example.com")
    answers = at_once((ANN, "DELETE", f"/api/access/profiles/{spare_id}", None),
                      (BO, "PUT", f"/api/access/users/{person.id}/profile", {"profile_id": spare_id}))
    db_session.expire_all()
    there = db_session.query(AccessProfile).filter_by(name="Spare").count()
    given = db_session.get(User, person.id).profile_id
    assert (sorted(answer.status_code for answer in answers), there, given) in (([200, 404], 0, None), ([200, 409], 1, spare_id))
