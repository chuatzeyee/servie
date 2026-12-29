"""app.page_headers: what a page may load and run, and the headers of every answer."""

import base64
import hashlib

from fastapi.testclient import TestClient

from app import main
from app.page_headers import NOT_A_PAGE, page_policies, page_policy


def _hash(script: str) -> str:
    return f"'sha256-{base64.b64encode(hashlib.sha256(script.encode()).digest()).decode()}'"


def test_only_the_scripts_a_page_was_built_with_may_run():
    policy = page_policy(
        '<script>first()</script><script type="module" src="main.js"></script>\n<SCRIPT nonce="x">\nsecond()\n</SCRIPT>')
    scripts = next(part for part in policy.split("; ") if part.startswith("script-src"))
    assert set(scripts.split()) == {"script-src", "'self'", _hash("first()"), _hash("\nsecond()\n")}
    assert "frame-ancestors 'self'" in policy and "default-src 'self'" in policy
    assert page_policy("<p>no script</p>").split("; ")[1] == "script-src 'self'"


def test_the_hash_is_of_what_a_browser_reads(tmp_path):
    (tmp_path / "a.html").write_bytes(b"<script>a()\r\nb()</script>")
    assert _hash("a()\nb()") in page_policies(tmp_path)[tmp_path / "a.html"]


def test_pages_get_their_own_policy_and_everything_else_none(tmp_path, monkeypatch):
    static = tmp_path / "static"
    (static / "more").mkdir(parents=True)
    (static / "index.html").write_text("<script>start()</script>")
    (static / "more" / "other.html").write_text("<script>other()</script>")
    (static / "main.js").write_text("start()")
    monkeypatch.setattr(main, "__file__", str(tmp_path / "main.py"))
    client = TestClient(main.create_app())  # not started: no database is needed

    for path, script in (("/", "start()"), ("/tasks", "start()"), ("/more/other.html", "other()")):
        policy = client.get(path).headers["content-security-policy"]
        assert _hash(script) in policy, path
        assert policy.count("'sha256-") == 1, path
    for path in ("/main.js", "/api/health"):
        assert client.get(path).headers["content-security-policy"] == NOT_A_PAGE, path
    for path in ("/", "/main.js", "/api/health", "/api/users/me"):
        headers = client.get(path).headers
        assert headers["x-content-type-options"] == "nosniff", path
        assert headers["referrer-policy"] == "same-origin", path


def test_the_documentation_page_can_load_its_scripts(client):
    assert "content-security-policy" not in client.get("/api/docs").headers
