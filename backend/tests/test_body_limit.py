"""Too large a request is refused before it is read, signed in or not."""

import pytest

from app import optional
from app.body_limit import FILE_LIMIT, FILE_ROUTES, LIMIT, MB, OWN_LIMIT, TOO_LARGE


def pieces(size):
    sent = 0
    while sent < size:
        yield b"x" * MB
        sent += MB
        pieces.sent = sent


@pytest.mark.parametrize("path, limit", [("/api/auth/login", LIMIT), ("/api/tickets/upload", FILE_LIMIT)])
def test_a_request_over_the_limit_is_refused(client, path, limit):
    resp = client.post(path, content=b"x" * (limit + 1))
    assert (resp.status_code, resp.json()["detail"]) == (413, TOO_LARGE)


def test_a_request_that_does_not_say_its_size_is_stopped(client):
    resp = client.post("/api/auth/login", content=pieces(LIMIT + 2 * MB), headers={"Content-Type": "application/json"})
    assert resp.status_code == 413


def test_the_logo_says_its_own_limit(client, admin_headers):
    resp = client.put("/api/profile/logo", content=b"x" * (LIMIT + 1), headers=admin_headers)
    assert (resp.status_code, resp.json()["detail"]) == (413, "The logo can be at most 1 MB. Choose a smaller one")


@pytest.mark.parametrize("path", ["/api/tickets/upload", "/api/tickets/import/inspect", "/api/chatbot/kb"])
def test_a_file_of_the_documented_size_gets_through(client, admin_headers, path):
    files = {"file": ("a.xml" if "kb" in path else "a.xlsx", b"x" * (30 * MB))}
    resp = client.post(path, files=files, data={"system": "other"} if "inspect" in path else {}, headers=admin_headers)
    assert resp.status_code == 400, resp.text  # read, and found to be no such file


def test_every_route_that_takes_a_file_is_known(client):
    """A new one must be given its limit."""
    paths = client.app.openapi()["paths"]
    takes = {path for path, ways in paths.items() for way in ways.values()
             if "multipart/form-data" in way.get("requestBody", {}).get("content", {})}
    assert len(takes) >= 3 and takes <= FILE_ROUTES | OWN_LIMIT | optional.own_limit_paths()


def test_an_ordinary_request_is_untouched(client, admin_headers):
    body = {"email": "nobody@example.com", "password": "x" * 100}
    assert client.post("/api/auth/login", json=body).status_code == 401
