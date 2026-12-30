"""What the function says of a wrong request is what FastAPI says, word for word: every endpoint gets
the same wrong values on both sides, the self-hosted server running here in the process."""

from __future__ import annotations

import json
from urllib.parse import quote

import pytest
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app import migrations
from app.db import make_engine
from app.models import Role
from app.security import create_access_token
from harness.client import CONTRACT
from harness.plugin import self_hosted as on_database
from harness.stack import HOSTED
from tests.conftest import make_user

MODELS = json.loads((HOSTED / "supabase/functions/servie/contract/models.json").read_text("utf-8"))
ENDPOINTS = [key for key, entry in CONTRACT.items() if "left_out" not in entry]
# sent for every field at once: each has its own error, and they come in the fields' order
VALUES = (
    None, True, 0, -1, 1.5, 7, 10**12, "", "  ", "x", "5", " 7 ", "1.0", "1.5", "1_0", "true", "OFF", "a\nb", "x" * 5000,
    [], ["x"], [None, 5], [{}], {}, {"x": 1}, {"x": {"level": 5}}, "2026-02-30", "2026-13-01", "2026-1-1", "20260101",
    "2026-02-03", "2026-02-03T00:00:00", "2026-02-03T01:00:00Z", "a@b", "a@example.com", "@example.com", "a@", "a b@example.com",
    "a@localhost", "https://desk.example.com:0", "Asia/Tokyo", "asia/tokyo", "manage",
)
TEXTS = ("", " ", "x", "5", "-1", "0", "1.0", "1.5", "true", "yes", "2026-02-30", "2026-02-03", "99999999999999999999", "a b", "é")
NOT_JSON = ("", "{", "[1,", '{"a" 1}', '{"a":}', "{'a': 1}", '{"a": 1,}', "[1, 2", "nul", '"open', '{"a": "\\x"}', "{} {}", "\t", '{"a": "\n"}', "null", "5", "[]")


@pytest.fixture(scope="module")
def self_hosted():
    engine = make_engine("sqlite://", poolclass=StaticPool)
    migrations.run(engine)
    with on_database(engine) as made, sessionmaker(bind=engine, expire_on_commit=False)() as db:
        user = make_user(db, "head@example.com", role=Role.admin)
        made.headers["Authorization"] = f"Bearer {create_access_token(user.id, 'admin')}"
        yield made


def _faults(response) -> list | None:
    """The list of what is wrong with a request; None where the request itself was fine."""
    detail = response.json().get("detail") if response.status_code == 422 else None
    if not isinstance(detail, list):
        return None
    for fault in detail:
        if fault["msg"].startswith("Value error, This pattern can't be used"):  # each language has its own words
            fault["msg"] = "Value error, This pattern can't be used"
    return detail


def _bodies(entry: dict) -> list:
    node = entry.get("body", {}).get("json")
    if node is None:
        return [None]
    while "of" in node and node["t"] != "list":
        node = node["of"]
    fields = MODELS[node["name"]]["fields"] if node["t"] == "model" else {}
    return [*({name: value for name in fields} for value in VALUES), {}, {"no_such_field": 1}, None, [], "text"]


def _requests(key: str) -> list[tuple[str, dict]]:
    entry, path = CONTRACT[key], key.split(" ")[1].replace(":path}", "}")
    plain = path
    for name in entry["path"]:
        plain = plain.replace(f"{{{name}}}", "999999")
    found = [(plain, {"json": body} if body is not None else {}) for body in _bodies(entry)]
    for text in TEXTS:
        filled = path
        for name in entry["path"]:
            filled = filled.replace(f"{{{name}}}", quote(text) or "x")
        if entry["path"] or entry["query"]:
            found.append((filled, {"params": {name: text for name in entry["query"]}}))
    return found


@pytest.mark.parametrize("key", ENDPOINTS)
def test_the_same_is_wrong_in_the_same_words(key, client, admin_headers, self_hosted):
    if key.startswith("DELETE") and "sample" in key:
        pytest.skip("takes nothing")
    method = key.split(" ")[0]
    for path, sent in _requests(key):
        ours = client.request(method, path, headers=admin_headers, **sent)
        theirs = self_hosted.request(method, path, **sent)
        assert _faults(ours) == _faults(theirs), (path, sent)


@pytest.mark.parametrize("text", NOT_JSON)
def test_a_body_that_is_no_json(text, client, admin_headers, self_hosted):
    for kind in ("application/json", "application/json; charset=utf-8", "text/plain", None):
        headers = {"Content-Type": kind} if kind else {}
        ours = client.patch("/api/settings", content=text, headers={**admin_headers, **headers})
        theirs = self_hosted.patch("/api/settings", content=text, headers=headers)
        assert (ours.status_code, _faults(ours)) == (theirs.status_code, _faults(theirs)), kind


def test_who_is_calling_comes_before_what_they_send(client, engineer_headers):
    """FastAPI reads the body first. Here a stranger's is not read at all: reading it costs processor time."""
    broken = {"content": "{", "headers": {"Content-Type": "application/json"}}
    assert client.patch("/api/settings", **broken).status_code == 401
    assert client.patch("/api/settings", content="{", headers={**broken["headers"], **engineer_headers}).status_code == 422
    assert client.patch("/api/settings", json={"session_hours": "x"}).status_code == 401


def test_an_unknown_path_and_a_wrong_method(client, self_hosted):
    for method, path in (("GET", "/api/nothing"), ("PUT", "/api/settings"), ("GET", "/")):
        ours, theirs = client.request(method, path), self_hosted.request(method, path)
        assert (ours.status_code, ours.json()) == (theirs.status_code, theirs.json())


EMAILS = (
    "a@example.com", " a@Example.COM ", "A.b+c@sub.example.org", "a@@example.com", "a@b@example.com", "a b@example.com",
    "a@exa mple.com", ".a@example.com", "a.@example.com", "a..b@example.com", "a@.example.com", "a@example.com.",
    "a@example..com", "a@-example.com", "a@example-.com", "a@example.com-", "a@example", "a@localhost", "a@x.local", "a@x.test",
    "a@example.123", "a@1.2.3.4", "(a)@example.com", "a,b@example.com", "a@exa_mple.com", "\u00e9@example.com", "a\\b@example.com",
    "a\tb@example.com", "x" * 65 + "@example.com", "a@" + "x" * 64 + ".com", "@", "a@", "@example.com", "a", "",
)


@pytest.mark.parametrize("email", EMAILS)
def test_the_same_addresses_are_taken_and_refused(email, client, self_hosted):
    body = {"requester_name": "A", "requester_email": email, "summary": "x"}
    ours, theirs = client.post("/api/intake", json=body), self_hosted.post("/api/intake", json=body)
    assert _faults(ours) == _faults(theirs)
