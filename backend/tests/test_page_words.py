"""The starter pack's examples and wording on the pages, and what it does where an organisation has its own."""
from datetime import date

import pytest

from app import pack, starter
from app.ai import chat
from app.kb import cull, scrub
from app.tickets import _install_fallback
from tests.conftest import make_user
from tests.test_chatbot import record


def test_the_pages_get_the_pack_s_wording(client, engineer_headers):
    words = client.get("/api/users/me", headers=engineer_headers).json()["data"]["words"]
    assert {key: words[key] for key in pack.value("PAGE_WORDS")} == pack.value("PAGE_WORDS")
    assert words["access_contact"] == "an administrator" and len(words["questions"]) == 6
    assert words["speech_language"] == ""  # the browser's


def test_the_public_request_form_gets_its_examples_without_signing_in(client):
    data = client.get("/api/profile").json()["data"]
    assert (data["example_location"], data["example_request"]) == (
        "Main office, room 2-10", "Set up 3 laptops for new joiners")


def test_a_temporary_password_does_not_name_a_team(client, admin_headers, db_session):
    user = make_user(db_session, "someone@example.com")
    temp = client.post(f"/api/users/{user.id}/reset-password", headers=admin_headers).json()["data"]["temp_password"]
    assert temp.startswith("temp-") and len(temp) >= 16
    assert client.post("/api/auth/login", json={"email": user.email, "password": temp}).status_code == 200


def test_without_listed_knowledge_bases_every_article_of_the_export_is_taken():
    body = "<p>Twenty characters or more of text.</p>"
    culled = cull(record("KB1", "One", body, kb="1" * 32) + record("KB2", "Two", body, kb="2" * 32), date(2026, 10, 25))
    assert [(a.number, a.knowledge_base) for a in culled.articles] == [("KB1", "Knowledge base"), ("KB2", "Knowledge base")]
    assert culled.dropped == {}


def test_the_import_asks_who_the_articles_are_for_when_no_knowledge_base_is_listed(client, manager_headers, monkeypatch):
    def asks():
        return client.get("/api/chatbot/status", headers=manager_headers).json()["data"]["import_asks_readers"]

    assert asks() is True
    monkeypatch.setattr(starter, "KNOWLEDGE_BASES", {"1" * 32: "Help articles"})
    assert asks() is False  # articles of any other knowledge base are left out


def test_the_example_article_of_the_chatbot_s_rules_is_the_pack_s():
    assert "such as [KB0000001]" in chat.system_prompt()


@pytest.mark.parametrize("text, scrubbed", [
    ("Call +44 20 7946 0958 today", "Call [phone] today"),
    ("Call (202) 555-0147 or 020 7946 0958", "Call [phone] or [phone]"),
    ("Mail ana@example.com", "Mail [email]"),
    ("Call me on 2345 6789, 2345-6789 or 23456789.", "Call me on [phone], [phone] or [phone]."),
    ("Call 555-0147", "Call [phone]"),
    ("Tel.07700 900123 or 07700900123", "Tel.[phone] or [phone]"),
    ("Call 2025550147, or 98765 43210", "Call [phone], or [phone]"),
    ("INC0012345 on 2026-12-27 at 192.0.2.10, KB0000001", "INC0012345 on 2026-12-27 at 192.0.2.10, KB0000001"),
    *((same, same) for same in (
        "Exchange 2016 2019, KB5034441, build 10.0.22631.4602", "Backup-20261227 ran 0900-1700 and 2000-2200, 20261227",
        "Error 0x80070005 on LT-01024, 12345678 bytes, room 2-10")),
])
def test_phone_numbers_as_most_countries_write_them_are_removed(text, scrubbed):
    assert scrub(text, []) == scrubbed


def test_the_application_named_after_install():
    assert _install_fallback("please install Zotero on my laptop") == "Zotero"
