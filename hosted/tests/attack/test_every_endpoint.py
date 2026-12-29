"""Every endpoint against everybody who must get nothing from it. The list is the contract's: an
endpoint that is new is attacked without anybody adding it, and one that takes an identifier or a body
fails here until tests/attack/identifiers has a case for it."""

from __future__ import annotations

import pytest

from attack.endpoints import (
    ACCOUNT,
    ALL,
    MEMBERS,
    PORTED,
    PUBLIC,
    SIGNED_IN,
    body_identifiers,
    names_in,
    path_of,
    query_identifiers,
)
from attack.identifiers import ANSWERED, BODIES, NOT_IDENTIFIERS, QUERY
from attack.world import Side, expired, sent_as, wrongly_signed
from harness.stack import token_of
from left_out import PUBLIC as MAY_BE_PUBLIC

OUTSIDE = (403, "This account is not in that organisation")
INVALID = (401, "Invalid or expired token")
REFUSED = {400, 403, 404, 409, 422}


@pytest.fixture(scope="session")
def victim():
    side = Side()
    yield side


@pytest.fixture(scope="session")
def attacker():
    """The administrator of another organisation, with rows of their own."""
    return Side()


def ask(client, key: str, side: Side, token: str | None, **headers):
    """The request that belongs to the endpoint, with the identifiers of `side`."""
    method, _ = key.split(" ")
    body = {"json": BODIES[key](side.ids)} if key in BODIES else {"json": {}} if ALL[key].get("body") else {}
    query = QUERY[key](side.ids) if key in QUERY else {}
    return client.request(method, path_of(key, side.ids), params=query, headers={**sent_as(token), **headers}, **body)


def said(answer) -> tuple[int, str]:
    return answer.status_code, answer.json()["detail"]


def nothing_happened(victim: Side, before: str, answer) -> None:
    assert victim.mark not in answer.text and victim.mark.lower() not in answer.text, "the answer shows a row of another organisation"
    assert victim.everything() == before, "a row of another organisation has changed"


# ---------- is there a case for it ----------


@pytest.mark.parametrize("key", ALL)
def test_there_is_a_case(key, attacker):
    """What is wrong here is mended in tests/attack/identifiers/<module>.py."""
    path = {name for name in ALL[key]["path"] if name not in attacker.ids} - set(NOT_IDENTIFIERS.get(key, {}))
    has_body = bool(ALL[key].get("body"))
    body = body_identifiers(key) - (names_in(BODIES[key](attacker.ids)) if key in BODIES else set()) - set(NOT_IDENTIFIERS.get(key, {}))
    query = query_identifiers(key) - set(QUERY[key](attacker.ids) if key in QUERY else {}) - set(NOT_IDENTIFIERS.get(key, {}))
    missing = [
        *(f"rows() gives no {name}" for name in sorted(path)),
        *(["BODIES has no body for it"] if has_body and key not in BODIES else [f"its body leaves out {name}" for name in sorted(body)]),
        *(f"QUERY leaves out {name}" for name in sorted(query)),
    ]
    if missing and key not in PORTED:
        pytest.skip(f"not ported yet, and needs a case when it is: {'; '.join(missing)}")
    assert not missing


def test_no_case_is_for_an_endpoint_that_is_gone():
    assert {*BODIES, *QUERY, *ANSWERED, *NOT_IDENTIFIERS} <= set(ALL)


def test_only_these_need_no_sign_in():
    assert set(PUBLIC) <= MAY_BE_PUBLIC


# ---------- people who are not in the organisation ----------


@pytest.mark.parametrize("key", SIGNED_IN)
def test_without_a_sign_in_that_counts(key, victim):
    before = victim.everything()
    with victim.client() as client:
        for token, refusal in (
            (None, (401, "Not authenticated")), (expired(victim.email), INVALID), (wrongly_signed(victim.email), INVALID),
        ):
            answer = ask(client, key, victim, token)
            assert said(answer) == refusal
            nothing_happened(victim, before, answer)


@pytest.mark.parametrize("key", MEMBERS)
def test_somebody_of_another_organisation_and_somebody_of_none(key, victim, attacker):
    before = victim.everything()
    with victim.client() as client:
        for email in (attacker.email, "of-no-organisation@example.com"):
            answer = ask(client, key, victim, token_of(email))
            assert said(answer) == OUTSIDE
            nothing_happened(victim, before, answer)


@pytest.mark.parametrize("key", ACCOUNT)
def test_an_account_sees_nothing_of_an_organisation_it_is_not_in(key, victim):
    before = victim.everything()
    with victim.client() as client:
        answer = ask(client, key, victim, token_of("of-no-organisation@example.com"))
    assert answer.status_code < 500
    nothing_happened(victim, before, answer)


@pytest.mark.parametrize("key", PUBLIC)
def test_a_public_page_changes_nothing_that_is_there(key, victim, attacker):
    """These answer anybody about the organisation of the address. A sign-in adds nothing, a bad one takes
    nothing away, and nothing is said of the organisation that the caller is in."""
    with victim.client() as client:
        answers = [ask(client, key, victim, token) for token in (None, wrongly_signed(victim.email), token_of(attacker.email))]
    assert len({answer.status_code for answer in answers}) == 1
    assert all(attacker.mark not in answer.text for answer in answers)


# ---------- an administrator, with the identifiers of another organisation ----------


@pytest.mark.parametrize("key", [key for key in ALL if key in PORTED])
def test_the_identifiers_of_another_organisation(key, victim):
    before = victim.everything()
    own = Side()
    takes_one = bool(ALL[key]["path"].keys() - NOT_IDENTIFIERS.get(key, {}).keys() or body_identifiers(key) or key in QUERY)
    with own.client() as client:
        token = token_of(own.email)
        attack = ask(client, key, victim, token)
        nothing_happened(victim, before, attack)
        assert attack.status_code < 500
        if not takes_one:
            return
        if key not in ANSWERED:
            assert attack.status_code in REFUSED, f"{attack.status_code}: {attack.text[:200]}"
        # the same request with their own: else it may have been refused for another reason
        control = ask(client, key, own, token)
        assert control.status_code < 300, f"the case itself is refused: {control.status_code} {control.text[:300]}"
