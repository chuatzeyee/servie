"""The organisation profile (app.org_profile): where its values come from, who may read them, and
the places that use them: sign-up, AI prompts, ticket links and the logo."""

import asyncio
import io
import json
import threading
from concurrent.futures import ThreadPoolExecutor, wait
from dataclasses import replace
from types import SimpleNamespace

import pytest
from PIL import Image

from app import org_profile, starter
from app.ai import chat
from app.ai.provider import AzureProvider
from app.config import get_settings
from app.models import AppSetting, User
from app.org_profile import get_profile, load_profile, mid_sentence, ticket_system_cors
from tests.conftest import make_user

SETTINGS = "/api/settings"
LOGO = "/api/profile/logo"


def picture(kind: str, **options) -> bytes:
    out = io.BytesIO()
    Image.new("RGB", (8, 6), (20, 120, 220)).save(out, kind, **options)
    return out.getvalue()


PNG, JPEG, WEBP = picture("PNG"), picture("JPEG"), picture("WEBP")
SVG = b'<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'


def save(client, headers, **changes):
    return client.patch(SETTINGS, json=changes, headers=headers)


def register(client, email):
    return client.post(
        "/api/auth/register",
        json={"email": email, "password": "long-enough-pass", "full_name": "New Person"},
    )


# ---------- values ----------


def test_starter_defaults(client):
    p = get_profile()
    assert (p.name, p.short_name, p.division) == ("Your organisation", "IT", "")
    assert (p.timezone, p.fy_start_month, p.banner) == ("UTC", 1, "")
    assert (p.email_domains, p.ticket_system_url, p.ticket_system_name) == ((), "", "")
    assert p.dataset_labels == {"interaction": "Walk-ups", "incident": "Incidents"}
    assert p.storage_label == "Storage Device Management"
    assert (p.weekly_recipient, p.weekly_label) == ("", "Management Weekly Update")
    assert p.email_label == "Work email"


def test_environment_wins_over_the_pack_and_the_database_over_both(client, admin_headers, db_session, monkeypatch):
    monkeypatch.setattr(get_settings(), "allowed_email_domain", "env.example.com")
    monkeypatch.setattr(get_settings(), "servicenow_url", "https://env.example.com")
    p = load_profile(db_session)
    assert (p.email_domains, p.ticket_system_url) == (("env.example.com",), "https://env.example.com")
    assert p.ticket_system_name == "ServiceNow"  # what the variable has always been for

    assert save(client, admin_headers, email_domains=[], ticket_system_url="https://db.example.com").status_code == 200
    assert (get_profile().email_domains, get_profile().ticket_system_url) == ((), "https://db.example.com")


def test_every_field_can_be_edited(client, admin_headers):
    changes = {
        "org_name": "Northwind", "short_name": "Tech", "division": "Operations",
        "timezone": "Europe/London", "fy_start_month": 4, "banner": "INTERNAL",
        "email_domains": ["example.com"], "ticket_system_url": "https://desk.example.com",
        "ticket_system_name": "Service desk", "dataset_labels": {"interaction": "Counter visits", "incident": "Tickets"},
        "storage_label": "Drive loans", "weekly_recipient": "Director", "weekly_label": "Friday update",
    }
    resp = save(client, admin_headers, **changes)
    assert resp.status_code == 200, resp.text
    assert {k: resp.json()["data"][k] for k in changes} == changes
    p = get_profile()
    assert (p.name, p.timezone, p.fy_start_month) == ("Northwind", "Europe/London", 4)
    assert (p.dataset_labels, p.weekly_recipient) == (changes["dataset_labels"], "Director")


@pytest.mark.parametrize("bad", [
    {"timezone": "Mars/Olympus"}, {"timezone": "../../etc/passwd"}, {"timezone": ""},
    {"fy_start_month": 0}, {"fy_start_month": 13},
    {"org_name": "  "}, {"short_name": ""}, {"org_name": "Two\nlines"}, {"banner": "x" * 81},
    {"email_domains": ["not a domain"]}, {"email_domains": ["*"]}, {"email_domains": [""]},
    {"ticket_system_url": "javascript:alert(1)"}, {"ticket_system_url": "https://a.example.com/?x=1"},
    {"ticket_system_url": "https://user:wrong@example.com"}, {"ticket_system_url": "https://a.example.com:99999"},
    {"dataset_labels": {"interaction": "Only one"}},
    {"dataset_labels": {"interaction": "A", "incident": "B", "other": "C"}},
    {"allowed_email_domain": "example.com"},
    {"email_label": "Any email"},  # the pack's wording, not a setting
])
def test_bad_values_are_refused(client, admin_headers, bad):
    before = get_profile()
    assert save(client, admin_headers, **bad).status_code == 422
    assert get_profile() == before


def test_domains_and_address_are_tidied(client, admin_headers):
    data = save(client, admin_headers, email_domains=[" Example.COM", "@example.org", "example.com"],
                ticket_system_url="https://desk.example.com/").json()["data"]
    assert data["email_domains"] == ["example.com", "example.org"]
    assert data["ticket_system_url"] == "https://desk.example.com"


# ---------- sign-up ----------


def test_without_domains_any_address_registers_and_waits_for_approval(client, admin_headers):
    resp = register(client, "someone@anywhere.example")
    assert resp.status_code == 201, resp.text
    assert resp.json()["data"]["status"] == "pending"


def test_only_the_listed_domains_register(client, admin_headers):
    assert save(client, admin_headers, email_domains=["shop.example", "example.org"]).status_code == 200
    assert register(client, "a@shop.example").status_code == 201
    assert register(client, "b@Example.org").status_code == 201
    for email in ("a@evil-shop.example", "a@sub.shop.example", "a@shop.example.evil.example"):
        refused = register(client, email)
        assert refused.status_code == 400, email
    assert "@shop.example" in refused.json()["detail"] and "@example.org" in refused.json()["detail"]


def test_no_domains_and_no_approval_together_are_refused(client, admin_headers, monkeypatch):
    monkeypatch.setattr(starter, "APPROVAL_OPTIONAL", True)
    refused = save(client, admin_headers, approval_required=False)
    assert refused.status_code == 422
    assert "domain" in refused.json()["detail"]

    both = save(client, admin_headers, approval_required=False, email_domains=["example.com"])
    assert both.status_code == 200, both.text
    refused = save(client, admin_headers, email_domains=[])
    assert refused.status_code == 422
    assert get_profile().email_domains == ("example.com",)


def test_sign_up_still_waits_if_the_domains_go_missing_another_way(client, db_session, admin_headers, monkeypatch):
    """An environment setting removed later must not open sign-up to everyone."""
    monkeypatch.setattr(starter, "APPROVAL_OPTIONAL", True)
    db_session.add(AppSetting(key="approval_required", value="false"))
    db_session.commit()
    assert register(client, "a@example.com").json()["data"]["status"] == "pending"


def test_a_removed_domain_cannot_register_while_the_profile_is_stale(client, admin_headers, monkeypatch):
    save(client, admin_headers, email_domains=["example.com"])
    stale = replace(get_profile(), email_domains=("old.example.com",))
    monkeypatch.setattr(org_profile, "_profile", stale)
    assert register(client, "a@old.example.com").status_code == 400
    assert register(client, "a@example.com").status_code == 201


def test_an_international_domain_registers(client, admin_headers):
    resp = save(client, admin_headers, email_domains=["example.xn--p1ai", "xn--e1afmkfd.example"])
    assert resp.status_code == 200, resp.text
    assert register(client, "a@xn--e1afmkfd.example").status_code == 201
    assert register(client, "b@\u043f\u0440\u0438\u043c\u0435\u0440.example").status_code == 201  # the same domain, as people write it
    assert register(client, "a@xn--e1afmkfd.example.org").status_code == 400
    assert save(client, admin_headers, email_domains=["example.xn--"]).status_code == 422


# ---------- keeping the loaded profile current ----------


def test_an_older_read_never_replaces_a_newer_one(db_session, monkeypatch):
    values = org_profile.get_settings_payload(db_session)
    old_read, go_on = threading.Event(), threading.Event()

    def read(which):
        if which == "old":
            old_read.set()
            go_on.wait(5)
        return {**values, "org_name": which}

    monkeypatch.setattr(org_profile, "get_settings_payload", read)
    first = threading.Thread(target=load_profile, args=("old",))
    second = threading.Thread(target=load_profile, args=("new",))
    first.start()
    assert old_read.wait(5)
    second.start()
    second.join(0.3)  # unguarded, the newer read is stored here and the older one after it
    go_on.set()
    first.join(5)
    second.join(5)
    assert get_profile().name == "new"


@pytest.fixture()
def failed_reload(db_session, monkeypatch):
    """The last reload failed and "Before" is held. `read` may be replaced; `reads` counts its calls."""
    values = org_profile.get_settings_payload(db_session)
    state = SimpleNamespace(now=1000.0, reads=0, read=lambda: "After")

    def payload(_db):
        state.reads += 1
        return {**values, "org_name": state.read()}

    monkeypatch.setattr(org_profile, "get_settings_payload", payload)
    monkeypatch.setattr(org_profile, "time", SimpleNamespace(monotonic=lambda: state.now), raising=False)
    monkeypatch.setattr(org_profile, "_profile", replace(get_profile(), name="Before"))
    monkeypatch.setattr(org_profile, "_stale", True)
    return state


def fail():
    raise OSError("disk")


def test_a_reload_that_fails_after_a_save_is_tried_again(client, admin_headers, monkeypatch):
    save(client, admin_headers, org_name="Before")
    read, failures = org_profile.get_settings_payload, [OSError("disk")]

    def flaky(db):
        if failures:
            raise failures.pop()
        return read(db)

    monkeypatch.setattr(org_profile, "get_settings_payload", flaky)
    resp = save(client, admin_headers, org_name="After")
    assert (resp.status_code, resp.json()["data"]["org_name"]) == (200, "After")  # it was saved
    assert get_profile().name == "After"


def test_others_get_the_last_good_values_at_once_while_one_retries(failed_reload):
    reading, go_on = threading.Event(), threading.Event()

    def slow():
        reading.set()
        go_on.wait(5)
        return "After"

    failed_reload.read = slow
    with ThreadPoolExecutor(9) as pool:
        retrying = pool.submit(get_profile)
        try:
            assert reading.wait(5)
            others = [pool.submit(get_profile) for _ in range(8)]
            assert {f.result(timeout=2).name for f in others} == {"Before"}
            assert not retrying.done()
        finally:
            go_on.set()
        assert retrying.result(timeout=5).name == "After"
    assert failed_reload.reads == 1


@pytest.mark.parametrize("outcome, name", [(lambda: "After", "After"), (fail, "Before")])
def test_many_callers_after_a_failure_cause_one_read(failed_reload, monkeypatch, outcome, name):
    """Even those that saw the failure before the retry, and reach the lock only after it."""
    callers, lock = 8, org_profile._lock
    all_here = threading.Barrier(callers)

    class Gate:
        def acquire(self, blocking=True):
            all_here.wait(5)
            return lock.acquire()  # each in turn gets the lock

        release = staticmethod(lock.release)

        def __enter__(self):
            return self.acquire()

        def __exit__(self, *_):
            lock.release()

    failed_reload.read = outcome
    monkeypatch.setattr(org_profile, "_lock", Gate())
    with ThreadPoolExecutor(callers) as pool:
        list(pool.map(lambda _: get_profile(), range(callers)))
    assert failed_reload.reads == 1
    assert org_profile._profile.name == name


def test_failed_retries_leave_a_pause(failed_reload):
    failed_reload.read = fail
    assert get_profile().name == "Before"  # the last good values, not the pack's
    failed_reload.read = lambda: "After"
    failed_reload.now += org_profile.RETRY_PAUSE_S - 0.1
    assert (get_profile().name, failed_reload.reads) == ("Before", 1)
    failed_reload.now += 0.1
    assert (get_profile().name, failed_reload.reads) == ("After", 2)


def test_a_retry_that_works_is_the_last(failed_reload):
    assert get_profile().name == "After"
    assert org_profile._stale is False
    failed_reload.now += 60
    get_profile()
    assert failed_reload.reads == 1


def test_a_save_during_a_retry_still_wins(failed_reload, db_session):
    reading, go_on = threading.Event(), threading.Event()

    def older_then_saved():
        if failed_reload.reads == 1:
            reading.set()
            go_on.wait(5)
            return "Older"
        return "Saved"

    failed_reload.read = older_then_saved
    with ThreadPoolExecutor(2) as pool:
        retrying = pool.submit(get_profile)
        try:
            assert reading.wait(5)
            saving = pool.submit(load_profile, db_session)
            assert not wait([saving], timeout=0.3).done  # it waits, rather than give up
        finally:
            go_on.set()
        retrying.result(timeout=5)
        assert saving.result(timeout=5).name == "Saved"
    assert (get_profile().name, org_profile._stale) == ("Saved", False)


# ---------- the open endpoint ----------


def test_the_open_endpoint_returns_only_what_the_sign_in_page_needs(client, db_session, admin_headers):
    save(client, admin_headers, ticket_system_url="https://desk.example.com", banner="INTERNAL",
         org_name="Northwind", email_domains=["example.com"], division="Operations",
         timezone="Asia/Tokyo", fy_start_month=7)
    resp = client.get("/api/profile")
    assert resp.json()["data"] == {
        "name": "Northwind", "short_name": "IT", "division": "Operations", "email_label": "Work email", "title_label": "Position", "approver": "an administrator", "banner": "INTERNAL", "email_domains": ["example.com"],
        "timezone": "Asia/Tokyo", "fy_start_month": 7, "has_logo": False, "setup_needed": False,
        "example_location": "Main office, room 2-10", "example_request": "Set up 3 laptops for new joiners", "request_audience": "staff",
    }
    assert "desk.example.com" not in resp.text


def test_setup_is_needed_until_there_is_a_user(client, db_session):
    assert db_session.query(User).count() == 0
    assert client.get("/api/profile").json()["data"]["setup_needed"] is True
    make_user(db_session, "first@example.com")
    assert client.get("/api/profile").json()["data"]["setup_needed"] is False


# ---------- the names the app's pages use ----------


def test_only_signed_in_people_get_the_names_the_pages_use(client, admin_headers, db_session):
    make_user(db_session, "reader@example.com")
    words = client.get("/api/users/me", headers=admin_headers).json()["data"]["words"]
    assert words == {
        "dataset_labels": {"interaction": "Walk-ups", "incident": "Incidents"},
        "storage_label": "Storage Device Management", "storage_item": "Storage device", "storage_note": "",
        "storage_title": "",
        "weekly_heading": "Management Weekly Update",
        "weekly_note": "The Management Weekly Update always covers both.",
        "picture_name": "it_ticket_summary", "uploads": "Walk-ups and Incidents",
        "alerts_reason": "monitoring alert", "facilities_reason": "facilities category",
        **starter.PAGE_WORDS,
    }
    signed_in = client.post("/api/auth/login", json={"email": "reader@example.com", "password": "correct-horse-battery"})
    target = db_session.query(User).filter_by(email="reader@example.com").one()
    viewing = client.post(f"/api/access/view-as/{target.id}", headers=admin_headers)
    assert signed_in.json()["data"]["user"]["words"] == viewing.json()["data"]["user"]["words"] == words
    assert "words" not in client.get("/api/profile").json()["data"]


def test_the_names_follow_the_profile(client, admin_headers):
    save(client, admin_headers, short_name="R&D Tech", weekly_recipient="Sam", weekly_label="Friday Note",
         storage_label="Encrypted Drives", dataset_labels={"interaction": "Desk visits", "incident": "Calls"})
    words = client.get("/api/users/me", headers=admin_headers).json()["data"]["words"]
    assert (words["picture_name"], words["storage_label"], words["uploads"]) == (
        "r_d_tech_ticket_summary", "Encrypted Drives", "Desk visits and Calls")
    # the report keeps its own title, whoever reads it
    assert (words["weekly_heading"], words["weekly_note"]) == (
        "Friday Note", "The Friday Note always covers both.")


def test_a_name_inside_a_sentence():
    assert [mid_sentence(n) for n in ("Storage device", "USB", "", "X")] == ["storage device", "USB", "", "x"]


# ---------- AI prompts ----------


class _Model:
    """Stands in for the Azure client and keeps the prompts it was sent."""

    def __init__(self):
        self.prompts = []
        self.chat = self.completions = self

    def create(self, messages, **_):
        self.prompts.append(messages[0]["content"])
        message = type("M", (), {"content": "[]"})()
        return type("R", (), {"choices": [type("C", (), {"message": message})()]})()


def test_a_changed_name_is_in_the_next_prompt(client, admin_headers):
    provider = AzureProvider.__new__(AzureProvider)
    provider._client, provider._deployment = _Model(), "model"

    def prompts():
        provider._client.prompts.clear()
        provider.clean_minutes("hello")
        provider.classify_tickets([{"id": 1, "description": "x"}], ["Other"])
        provider.analyse_tickets("digest")
        return [*provider._client.prompts, chat.system_prompt()]

    assert all("Your organisation" in p for p in prompts())
    assert save(client, admin_headers, org_name="Northwind {Labs}", short_name="Tech").status_code == 200
    after = prompts()
    assert all("Northwind {Labs}" in p and "Your organisation" not in p for p in after)
    assert "ask the Tech team" in chat.no_stats()
    assert "suggest raising a ticket with the Tech team;" in after[-1]


# ---------- ticket system ----------


def test_the_ticket_system_comes_with_the_signed_in_user_only(client, admin_headers, engineer_headers, db_session):
    save(client, admin_headers, ticket_system_url="https://desk.example.com", ticket_system_name="Deskpro")
    expected = {"name": "Deskpro", "url": "https://desk.example.com", "incident_type_field": "", "direct_upload": False}
    assert client.get("/api/users/me", headers=engineer_headers).json()["data"]["ticket_system"] == expected
    make_user(db_session, "signs-in@example.com")
    signed_in = client.post("/api/auth/login", json={"email": "signs-in@example.com", "password": "correct-horse-battery"})
    assert signed_in.json()["data"]["user"]["ticket_system"] == expected
    target = db_session.query(User).filter_by(email="signs-in@example.com").one()
    viewed = client.post(f"/api/access/view-as/{target.id}", headers=admin_headers)
    assert viewed.json()["data"]["user"]["ticket_system"] == expected
    assert "Deskpro" not in client.get("/api/profile").text


def test_the_help_prompt_names_the_ticket_system(client, admin_headers):
    assert "say the article in the ticket system has them" in chat.system_prompt()
    save(client, admin_headers, ticket_system_name="Desk {pro}")
    assert "say the article in Desk {pro} has them" in chat.system_prompt()
    assert "ServiceNow" not in chat.system_prompt()


def test_only_the_ticket_system_s_own_page_may_read_an_answer(client, admin_headers):
    assert ticket_system_cors("") == ticket_system_cors(None) == ticket_system_cors("https://desk.example.com") == {}
    save(client, admin_headers, ticket_system_url="https://Desk.example.com/helpdesk")
    allowed = {"Access-Control-Allow-Origin": "https://desk.example.com"}
    assert ticket_system_cors("https://desk.example.com") == allowed
    assert ticket_system_cors("https://desk.example.com.evil.example") == {}


@pytest.mark.parametrize(("address", "origin"), [
    ("https://desk.example.com:443", "https://desk.example.com"),
    ("http://desk.example.com:80/help", "http://desk.example.com"),
    ("https://desk.example.com:8443", "https://desk.example.com:8443"),
    ("http://desk.example.com:443", "http://desk.example.com:443"),
])
def test_a_browser_s_origin_leaves_out_the_default_port(client, admin_headers, address, origin):
    assert save(client, admin_headers, ticket_system_url=address).status_code == 200
    assert ticket_system_cors(origin) == {"Access-Control-Allow-Origin": origin}


def test_an_unreadable_address_from_the_environment_opens_nothing(monkeypatch):
    monkeypatch.setattr(get_settings(), "servicenow_url", "https://desk.example.com:99999")
    assert ticket_system_cors("https://desk.example.com:99999") == {}


# ---------- logo ----------


def test_no_logo_at_first(client):
    assert client.get(LOGO).status_code == 404


@pytest.mark.parametrize(("data", "mime"), [(PNG, "image/png"), (JPEG, "image/jpeg"), (WEBP, "image/webp")],
                         ids=["png", "jpeg", "webp"])
def test_a_logo_is_stored_and_served_by_its_checked_type(client, admin_headers, data, mime):
    # the declared type is never trusted
    put = client.put(LOGO, content=data, headers={**admin_headers, "Content-Type": "text/html"})
    assert put.status_code == 200, put.text
    assert client.get("/api/profile").json()["data"]["has_logo"] is True
    got = client.get(LOGO)
    assert (got.content, got.headers["content-type"]) == (data, mime)
    assert got.headers["x-content-type-options"] == "nosniff"
    again = client.get(LOGO, headers={"If-None-Match": got.headers["etag"]})
    assert (again.status_code, again.content) == (304, b"")


def test_a_second_logo_replaces_the_first(client, admin_headers):
    client.put(LOGO, content=PNG, headers=admin_headers)
    client.put(LOGO, content=JPEG, headers=admin_headers)
    assert client.get(LOGO).content == JPEG


@pytest.mark.parametrize(("data", "code"), [
    (SVG, 415), (b"GIF89a" + b"\x00" * 20, 415), (b"", 415),
    (PNG + b"\x00" * (1024 * 1024), 413),
], ids=["svg", "gif", "empty", "too-large"])
def test_other_files_are_refused(client, admin_headers, data, code):
    resp = client.put(LOGO, content=data, headers={**admin_headers, "Content-Type": "image/png"})
    assert resp.status_code == code
    assert client.get(LOGO).status_code == 404


@pytest.mark.parametrize("data", [
    PNG[:8], PNG[:-1], PNG[:-12], PNG + b"<script>", PNG[:8] + PNG[-12:], PNG[:16] + bytes(8) + PNG[24:],
    JPEG[:4], JPEG[:-2], JPEG[:2] + JPEG[-2:], b"\xff\xd8\xff" + bytes(40) + b"\xff\xd9",
    WEBP[:12], WEBP[:-4], WEBP[:12] + b"JUNK" + WEBP[16:],
], ids=lambda data: f"{data[:4].hex()}-{len(data)}")
def test_a_damaged_image_is_refused(client, admin_headers, data):
    resp = client.put(LOGO, content=data, headers=admin_headers)
    assert (resp.status_code, resp.json()["detail"]) == (422, "This image is damaged or incomplete. Choose another")
    assert client.get(LOGO).status_code == 404


@pytest.mark.parametrize("data", [
    picture("JPEG", progressive=True), JPEG + b"\x00\x00", picture("WEBP", lossless=True),
    picture("WEBP", exif=b"Exif\x00\x00"),
], ids=["progressive", "padded", "lossless", "extended"])
def test_other_kinds_of_good_image_are_accepted(client, admin_headers, data):
    assert client.put(LOGO, content=data, headers=admin_headers).status_code == 200


def test_an_oversized_body_is_refused_before_it_is_all_read(client, admin_headers):
    """No declared length and 64 MB on offer: only a little over the 1 MB limit is taken."""
    chunk, offered, taken, sent = PNG[:8] + bytes(65528), 1024, [], []

    async def receive():
        taken.append(len(chunk))
        return {"type": "http.request", "body": chunk, "more_body": len(taken) < offered}

    async def send(message):
        sent.append(message)

    scope = {
        "type": "http", "asgi": {"version": "3.0"}, "http_version": "1.1", "method": "PUT", "scheme": "http",
        "path": LOGO, "raw_path": LOGO.encode(), "query_string": b"", "root_path": "",
        "headers": [(b"host", b"testserver"), (b"authorization", admin_headers["Authorization"].encode())],
        "client": ("testclient", 1), "server": ("testserver", 80), "state": {},
    }
    asyncio.run(client.app(scope, receive, send))
    assert sent[0]["status"] == 413
    assert sum(taken) <= 1024 * 1024 + len(chunk)


def test_an_uploaded_logo_can_be_removed(client, admin_headers):
    client.put(LOGO, content=PNG, headers=admin_headers)
    removed = client.delete(LOGO, headers=admin_headers)
    assert (removed.status_code, removed.json()["data"]) == (200, {"has_logo": False})
    assert client.get(LOGO).status_code == 404
    assert client.get("/api/profile").json()["data"]["has_logo"] is False
    history = client.get("/api/access/history?kind=setting", headers=admin_headers).json()["data"]
    assert any(row["detail"] == {"before": {"logo": {"mime": "image/png", "bytes": len(PNG)}}} for row in history)

    again = client.delete(LOGO, headers=admin_headers)
    assert (again.status_code, again.json()["detail"]) == (404, "There is no uploaded logo to remove")


def test_only_the_admin_settings_say_whether_a_logo_was_uploaded(client, admin_headers):
    def uploaded():
        return client.get(SETTINGS, headers=admin_headers).json()["data"]["logo_uploaded"]

    assert uploaded() is False
    client.put(LOGO, content=PNG, headers=admin_headers)
    assert uploaded() is True
    assert save(client, admin_headers, org_name="Northwind").json()["data"]["logo_uploaded"] is True
    assert "logo_uploaded" not in client.get("/api/profile").json()["data"]
    client.delete(LOGO, headers=admin_headers)
    assert uploaded() is False


def test_only_admins_change_the_logo(client, engineer_headers):
    assert client.delete(LOGO).status_code == 401
    assert client.delete(LOGO, headers=engineer_headers).status_code == 403
    assert client.put(LOGO, content=PNG).status_code == 401
    assert client.put(LOGO, content=PNG, headers=engineer_headers).status_code == 403


def test_the_profile_is_read_from_the_database_at_startup(client, db_session, monkeypatch):
    db_session.add(AppSetting(key="org_name", value=json.dumps("Northwind")))
    db_session.commit()
    monkeypatch.setattr(org_profile, "_profile", None)
    client.app.router.on_startup[-1]()
    assert get_profile().name == "Northwind"
