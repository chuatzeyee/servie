"""AI for self-hosters: any service with an OpenAI-compatible address, for AI_PROVIDER=openai and
for the chatbot (CHAT_API=openai). The service here is a real HTTP server on this computer, so the
address, the key, the waits and the broken replies are the real thing; nothing leaves the machine."""

import json
import logging
import socket
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

from app.ai import chat, openai_api
from app.ai.provider import AzureProvider, LocalProvider, OpenAIProvider, get_provider
from app.config import Settings, get_settings
from app.main import create_app
from app.routes import chatbot
from tests.test_chatbot import (
    AZURE,
    PROBLEM,
    TICKETS_QUESTION,
    _events,
    _fresh_index,  # noqa: F401 (a fixture for every test here)
    _settle,
    _upload_tickets,
    import_kb,
    staff_headers,  # noqa: F401 (a fixture)
)
from tests.test_ticket_rules_api import GIZMO, _batch, _row
from tests.ticket_fixtures import upload

KEY = "recognisable-fake-key"
PRINTER = {"question": "My label printer is locked"}


def said(text, **choice):
    return {"choices": [{"message": {"role": "assistant", "content": text}, "finish_reason": "stop", **choice}]}


def sse(*events, end="data: [DONE]\n\n"):
    return "".join(f"data: {json.dumps(e)}\n\n" for e in events) + end


def piece(text, finish=None):
    return {"choices": [{"delta": {"content": text}, "finish_reason": finish}]}


class Service:
    """Replies in order (the last one repeats): a dict as JSON, a str as it is, an int as that
    status, or a function that writes to the open connection itself."""

    def __init__(self):
        self.replies, self.calls = [said("ok")], []
        service = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                service.calls.append({"path": self.path, "key": self.headers.get("Authorization"),
                                      "headers": dict(self.headers), "body": body})
                reply = service.replies[0] if len(service.replies) == 1 else service.replies.pop(0)
                if callable(reply):
                    return reply(self)
                status = reply if isinstance(reply, int) else 200
                text = (json.dumps({"error": {"message": f"Incorrect API key provided: {KEY}"}}) if status != 200
                        else reply if isinstance(reply, str) else json.dumps(reply))
                self.send_response(status)
                self.send_header("Content-Length", str(len(text.encode())))
                self.end_headers()
                self.wfile.write(text.encode())

            def log_message(self, *_):
                pass

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.server.daemon_threads = True
        self.server.block_on_close = False
        self.address = f"http://127.0.0.1:{self.server.server_port}/v1"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()


@pytest.fixture()
def service():
    s = Service()
    yield s
    s.server.shutdown()
    s.server.server_close()


def refused_address():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return f"http://127.0.0.1:{s.getsockname()[1]}/v1"


@pytest.fixture()
def ai(service, monkeypatch):
    s = get_settings()
    for name, value in {"ai_provider": "openai", "ai_base_url": service.address, "ai_api_key": KEY,
                        "ai_model": "small-model"}.items():
        monkeypatch.setattr(s, name, value)
    return service


@pytest.fixture()
def bot(service, monkeypatch):
    s = get_settings()
    for name, value in {"chat_api": "openai", "chat_endpoint": service.address, "chat_key": KEY,
                        "chat_model": "small-model"}.items():
        monkeypatch.setattr(s, name, value)
    return service


def drip(handler):
    """A service that keeps the line alive and never answers."""
    handler.send_response(200)
    handler.end_headers()
    try:
        for _ in range(100):
            handler.wfile.write(b" ")
            handler.wfile.flush()
            time.sleep(0.05)
    except OSError:
        pass


def half(handler):
    """Closes part-way through a reply that promised more."""
    text = json.dumps(said("## Findings\nTickets rose"))[:60].encode()
    handler.send_response(200)
    handler.send_header("Content-Length", "500")
    handler.end_headers()
    handler.wfile.write(text)
    handler.close_connection = True


BAD = {
    "401": 401, "429": 429, "500": 500, "503": 503, "redirect": 302,
    "empty body": "", "no words": said(""), "null words": said(None), "blank words": said(" \n"),
    "not json": "<html>Welcome</html>", "not a reply": {"ok": True}, "no choices": {"choices": []},
    "a list": "[]", "cut at the token limit": said("Tickets rose by", finish_reason="length"),
    "stopped by an error": said("Tickets rose by", finish_reason="error"), "aborted": said("Tickets rose by", finish_reason="abort"),
    "an error beside the words": {**said("Tickets rose by"), "error": {"message": f"bad key {KEY}"}},
    "connection closed part-way": half, "slow": lambda h: time.sleep(1), "drips": drip,
}


# ---------- the provider ----------


def test_the_address_key_and_model_are_used(ai):
    ai.replies = [said("# Minutes")]
    provider = get_provider()
    assert provider.name == "openai" and provider.clean_minutes("hello") == "# Minutes"
    call = ai.calls[0]
    assert (call["path"], call["key"]) == ("/v1/chat/completions", f"Bearer {KEY}")
    # only what every service takes: some refuse temperature, response_format or a token limit
    assert set(call["body"]) == {"model", "messages"} and call["body"]["model"] == "small-model"


def test_a_local_server_needs_no_key_and_a_trailing_slash_is_fine(ai, monkeypatch):
    monkeypatch.setattr(get_settings(), "ai_api_key", "")
    monkeypatch.setattr(get_settings(), "ai_base_url", ai.address + "/")
    assert get_provider().clean_minutes("hello") == "ok"
    assert ai.calls[0]["path"] == "/v1/chat/completions" and ai.calls[0]["key"] is None


class _AzureClient:
    def __init__(self):
        self.sent = []
        self.chat = self.completions = self

    def create(self, **kwargs):
        self.sent.append(kwargs)
        message = type("M", (), {"content": "[]"})()
        return type("R", (), {"choices": [type("C", (), {"message": message})()]})()


def _use_all(provider):
    provider.clean_minutes("Ana: done", context="Weekly")
    provider.classify_tickets([{"id": 1, "description": "x" * 1000}], ["Other"])
    provider.analyse_tickets("Total: 3", "walk-ups")
    provider.extract_action_items("Ana: done")


def test_the_prompts_are_the_ones_azure_gets_and_azure_s_calls_are_unchanged(ai):
    azure = AzureProvider.__new__(AzureProvider)
    azure._client, azure._deployment = _AzureClient(), "gpt"
    _use_all(azure)
    ai.replies = [said("[]")]
    _use_all(OpenAIProvider())
    assert [c["body"]["messages"] for c in ai.calls] == [s["messages"] for s in azure._client.sent]
    assert [(set(s), s["model"], s["temperature"]) for s in azure._client.sent] == [
        ({"model", "messages", "temperature"}, "gpt", t) for t in (0.2, 0.0, 0.3, 0.0)]


@pytest.mark.parametrize("bad", BAD, ids=str)
def test_a_failed_reply_is_an_error_without_the_key(ai, monkeypatch, bad):
    monkeypatch.setattr(openai_api, "LIMIT", 0.4)
    ai.replies = [BAD[bad]]
    started = time.monotonic()
    with pytest.raises(openai_api.ServiceError) as caught:
        get_provider().clean_minutes("hello")
    assert time.monotonic() - started < 1.5
    seen, exc = "", caught.value
    while exc is not None:  # every exception behind it too
        seen, exc = seen + repr(exc) + str(exc), exc.__context__ or exc.__cause__
    assert KEY not in seen
    assert len(ai.calls) == 1  # never tried again


def test_a_key_that_cannot_be_sent_is_not_shown(ai, monkeypatch, caplog):
    for key in (KEY + "\nx", KEY + "\u201d"):  # the client's own message quotes the whole header
        monkeypatch.setattr(get_settings(), "ai_api_key", key)
        with pytest.raises(openai_api.ServiceError) as caught:
            get_provider().clean_minutes("hello")
        assert KEY not in repr(caught.value) and caught.value.__context__ is None and caught.value.__cause__ is None
    monkeypatch.setattr(get_settings(), "ai_api_key", KEY + "\n")  # as a secret read from a file ends
    assert get_provider().clean_minutes("hello") == "ok"


def test_one_request_has_one_time_limit_however_many_calls_it_makes(ai, monkeypatch):
    monkeypatch.setattr(openai_api, "LIMIT", 0.3)
    provider = get_provider()
    provider.clean_minutes("hello")
    time.sleep(0.35)
    with pytest.raises(openai_api.ServiceError):
        provider.extract_action_items("hello")
    assert len(ai.calls) == 1


def test_slow_calls_cannot_use_up_the_server(ai, monkeypatch):
    monkeypatch.setattr(openai_api, "_slots", threading.BoundedSemaphore(1))
    let_go = threading.Event()

    def held(handler):
        let_go.wait(5)
        handler.send_response(500)
        handler.end_headers()

    ai.replies = [held, said("ok")]

    def first():
        with pytest.raises(openai_api.ServiceError):
            get_provider().clean_minutes("one")

    thread = threading.Thread(target=first)
    thread.start()
    while not ai.calls:
        time.sleep(0.01)
    with pytest.raises(openai_api.ServiceError):  # at once, without waiting for the first
        get_provider().clean_minutes("two")
    let_go.set()
    thread.join()
    assert len(ai.calls) == 1 and get_provider().clean_minutes("three") == "ok"  # its place is free again


def test_an_empty_error_field_and_no_finish_reason_are_fine(ai, bot):
    ai.replies = [{**said("# Clean", finish_reason=None), "error": None}]
    assert get_provider().clean_minutes("hello") == "# Clean"
    ai.replies = [sse({**piece("Steps"), "error": None}, piece("", "stop"))]
    assert list(chat.stream("q", [], [])) == ["Steps"]


def test_silence_after_the_reply_began_is_caught_before_the_limit(ai, monkeypatch):
    monkeypatch.setattr(openai_api, "SILENCE", 0.2)

    def goes_quiet(handler):
        handler.send_response(200)
        handler.end_headers()
        handler.wfile.write(b" ")
        handler.wfile.flush()
        time.sleep(2)

    ai.replies = [goes_quiet]
    started = time.monotonic()
    with pytest.raises(openai_api.ServiceError):
        get_provider().clean_minutes("hello")
    assert time.monotonic() - started < 1

    def thinks_first(handler):  # a whole reply is written before anything is sent
        time.sleep(0.5)
        text = json.dumps(said("# Clean")).encode()
        handler.send_response(200)
        handler.send_header("Content-Length", str(len(text)))
        handler.end_headers()
        handler.wfile.write(text)

    ai.replies = [thinks_first]
    assert get_provider().clean_minutes("hello") == "# Clean"


def test_a_model_may_think_between_its_headers_and_its_first_word(ai, monkeypatch):
    monkeypatch.setattr(openai_api, "SILENCE", 0.2)

    def headers_first(handler):
        text = json.dumps(said("# Clean")).encode()
        handler.send_response(200)
        handler.send_header("Content-Length", str(len(text)))
        handler.end_headers()
        time.sleep(0.6)
        handler.wfile.write(text)

    ai.replies = [headers_first]
    assert get_provider().clean_minutes("hello") == "# Clean"
    monkeypatch.setattr(openai_api, "LIMIT", 0.3)  # but no longer than the whole request may take
    started = time.monotonic()
    with pytest.raises(openai_api.ServiceError):
        get_provider().clean_minutes("hello")
    assert time.monotonic() - started < 0.55


def test_a_service_that_does_not_read_the_request_is_given_up(monkeypatch):
    monkeypatch.setattr(openai_api, "WRITE", 0.2)
    with socket.socket() as deaf:
        deaf.bind(("127.0.0.1", 0))
        deaf.listen()
        started = time.monotonic()
        with pytest.raises(openai_api.ServiceError):
            openai_api.post(f"http://127.0.0.1:{deaf.getsockname()[1]}/v1", "", {"messages": "x" * 30_000_000},
                            started + 5)
        assert time.monotonic() - started < 3


# ---------- the built-in version answers, and the app says so ----------


@pytest.mark.parametrize("bad", ["401", "429", "500", "no words", "not json", "slow", "connection closed part-way",
                                 "refused"])
def test_the_summary_falls_back_and_names_the_built_in_analyser(client, engineer_headers, ai, monkeypatch, caplog, bad):
    monkeypatch.setattr(openai_api, "LIMIT", 0.4)
    upload(client, engineer_headers)
    if bad == "refused":
        monkeypatch.setattr(get_settings(), "ai_base_url", refused_address())
    ai.replies = [BAD.get(bad)]
    with caplog.at_level(logging.DEBUG):
        res = client.post("/api/tickets/analyse", headers=engineer_headers)
    data = res.json()["data"]
    assert data["provider"] == "local" and "tickets" in data["analysis"]
    assert KEY not in caplog.text and KEY not in res.text
    assert "AI ticket analysis failed (openai" in caplog.text


def test_the_summary_names_the_ai_when_it_wrote_it(client, engineer_headers, ai):
    upload(client, engineer_headers)
    ai.replies = [said("## Findings")]
    data = client.post("/api/tickets/analyse", headers=engineer_headers).json()["data"]
    assert (data["provider"], data["analysis"]) == ("openai", "## Findings")


def _minutes(client, headers, text="Ana: I will send the list"):
    hid = client.post("/api/huddles", json={"title": "Weekly"}, headers=headers).json()["data"]["id"]
    res = client.post(f"/api/huddles/{hid}/minutes", json={"raw_transcript": text}, headers=headers)
    assert res.status_code == 201, res.text
    items = client.get(f"/api/huddles/{hid}/action-items", headers=headers).json()["data"]
    return res.json()["data"], [i["text"] for i in items]


def test_minutes_come_from_the_ai_and_a_meeting_may_have_no_actions(client, admin_headers, ai):
    ai.replies = [said("# Clean"), said("")]
    minutes, items = _minutes(client, admin_headers)
    assert (minutes["model_used"], minutes["cleaned_minutes"], items) == ("openai", "# Clean", [])


def test_minutes_are_kept_and_all_built_in_when_either_call_fails(client, admin_headers, ai, caplog):
    for replies in ([429], [said("# Clean"), 503]):
        ai.replies = replies
        minutes, items = _minutes(client, admin_headers)
        assert minutes["model_used"] == "local" and "**Ana**" in minutes["cleaned_minutes"]
        assert items == ["Ana: I will send the list"]
    assert KEY not in caplog.text


def test_ai_labels_say_when_the_service_did_not_answer(client, manager_headers, ai, db_session, caplog):
    row = _row(db_session, _batch(db_session), "INC1", GIZMO)
    url = "/api/tickets/ai-classify"
    ai.replies = [429]
    res = client.post(url, headers=manager_headers)
    assert res.status_code == 503 and "did not answer" in res.text and KEY not in res.text + caplog.text
    ai.replies = [said("I could not do that")]
    assert client.post(url, headers=manager_headers).status_code == 503
    db_session.refresh(row)
    assert row.label_source == "rule"


def test_ai_labels_stop_at_a_dead_service_but_not_at_one_bad_reply(monkeypatch, ai, db_session):
    from types import SimpleNamespace

    from app.routes import ticket_rules

    monkeypatch.setattr(ticket_rules, "AI_CHUNK", 1)
    rows = [SimpleNamespace(id=i, description="x", kind="", topic="", application="", label_source="rule")
            for i in (1, 2, 3)]
    good = said(json.dumps([{"id": 3, "kind": "Issue", "topic": "VPN", "application": "VPN client"}]))
    ai.replies = [said("nonsense"), said("[]"), good]
    assert ticket_rules._ai_classify_rows(db_session, rows) == {"candidates": 3, "updated": 1, "incomplete": True}
    ai.calls.clear()
    ai.replies = [good, 429]
    result = ticket_rules._ai_classify_rows(db_session, [rows[2], rows[0], rows[1]])
    assert len(ai.calls) == 2 and result == {"candidates": 3, "updated": 1, "incomplete": True}


# ---------- the chatbot ----------


def test_a_plain_address_gets_a_bearer_key_and_nothing_optional(bot):
    bot.replies = [said(" Steps. ")]
    assert chat.answer("q", [], []) == "Steps."
    call = bot.calls[0]
    assert (call["path"], call["key"]) == ("/v1/chat/completions", f"Bearer {KEY}")
    assert set(call["body"]) == {"model", "messages"} and "api-key" not in {h.lower() for h in call["headers"]}


@pytest.mark.parametrize("address, plain", [
    (AZURE, False), (AZURE + "/", False),
    ("https://gateway.example.com", False), ("https://gateway.example.com/team/ai", False),
    ("https://api.example.com/v1", True), ("https://api.example.com/v1/", True),
    ("https://api.example.com/v1beta/openai", True), ("http://localhost:11434/v1", True),
])
def test_an_address_that_ends_in_a_version_is_a_plain_one(address, plain):
    assert Settings(chat_api="openai", chat_endpoint=address).chat_plain is plain
    assert Settings(chat_api="anthropic", chat_endpoint=address).chat_plain is False


def test_any_address_is_plain_when_the_settings_say_so(bot, monkeypatch):
    monkeypatch.setattr(get_settings(), "chat_api", "openai-plain")
    monkeypatch.setattr(get_settings(), "chat_endpoint", bot.address.replace("/v1", "/inference"))
    assert chat.ready() and chat.answer("q", [], []) == "ok"
    assert (bot.calls[0]["path"], bot.calls[0]["key"]) == ("/inference/chat/completions", f"Bearer {KEY}")


def test_a_local_chat_server_needs_no_key(bot, monkeypatch):
    monkeypatch.setattr(get_settings(), "chat_key", "")
    assert chat.ready() and chat.answer("q", [], []) == "ok" and bot.calls[0]["key"] is None
    monkeypatch.setattr(get_settings(), "chat_endpoint", AZURE)
    assert not chat.ready()  # Azure without its key stays off, as before


def test_the_answer_streams_from_a_plain_address(client, manager_headers, engineer_headers, bot):
    import_kb(client, manager_headers)
    _settle()
    bot.replies = [": warming up\n\n" + sse(piece("Bring it in "), piece("[KB0000001]"), piece("", "stop"))]
    events = _events(client.post("/api/chatbot/ask/stream", headers=engineer_headers, json=PRINTER))
    assert [d["text"] for e, d in events if e == "delta"] == ["Bring it in ", "[KB0000001]"]
    assert events[-1][0] == "done" and events[-1][1]["cited"] == ["KB0000001"]
    assert bot.calls[0]["body"]["stream"] is True
    bot.replies = [said("Whole answer [KB0000001]")]  # a server that ignores "stream"
    events = _events(client.post("/api/chatbot/ask/stream", headers=engineer_headers, json=PRINTER))
    assert [d["text"] for e, d in events if e == "delta"] == ["Whole answer [KB0000001]"]


@pytest.mark.parametrize("bad", [*BAD, "refused"], ids=str)
def test_the_chatbot_quotes_its_best_source_and_says_the_ai_did_not_answer(
    client, manager_headers, engineer_headers, bot, monkeypatch, caplog, bad
):
    import_kb(client, manager_headers)
    _settle()
    monkeypatch.setattr(openai_api, "LIMIT", 0.4)
    if bad == "refused":
        monkeypatch.setattr(get_settings(), "chat_endpoint", refused_address())
    bot.replies = [BAD.get(bad)]
    with caplog.at_level(logging.DEBUG):
        plain = client.post("/api/chatbot/ask", headers=engineer_headers, json=PRINTER)
        streamed = client.post("/api/chatbot/ask/stream", headers=engineer_headers, json=PRINTER)
    start = "The AI service did not answer, so here is the closest match, from KB0000001"
    assert plain.json()["data"]["answer"].startswith(start)
    events = _events(streamed)
    assert [e for e, _ in events] == ["sources", "delta", "done"] and events[1][1]["text"].startswith(start)
    assert events[1][1]["text"].endswith("[KB0000001]")  # so the page shows the article's card
    assert events[2][1]["cited"] == ["KB0000001"]
    assert KEY not in caplog.text + plain.text + streamed.text


@pytest.mark.parametrize("end", ["", "data: {\"choices\": [{\"del", sse(piece("", "length")), sse(piece("", "error")),
                                 sse({"error": {"message": f"bad key {KEY}"}})])
def test_an_answer_cut_off_part_way_is_not_passed_off_as_whole(client, manager_headers, engineer_headers, bot, end):
    import_kb(client, manager_headers)
    _settle()
    bot.replies = [sse(piece("Bring it"), end=end)]
    res = client.post("/api/chatbot/ask/stream", headers=engineer_headers, json=PRINTER)
    assert [e for e, _ in _events(res)] == ["sources", "delta", "error"] and KEY not in res.text


def test_the_fallback_never_quotes_a_past_case_to_staff(client, manager_headers, staff_headers, bot):  # noqa: F811
    _upload_tickets(client, manager_headers)
    bot.replies = [503]
    res = client.post("/api/chatbot/ask/stream", headers=staff_headers, json=TICKETS_QUESTION)
    assert _events(res)[-1][0] == "error"
    assert PROBLEM not in res.text and "Credential Manager" not in res.text and "INC900" not in res.text
    assert client.post("/api/chatbot/ask", headers=staff_headers, json=TICKETS_QUESTION).status_code == 503


def test_the_fallback_never_quotes_a_staff_only_article(client, manager_headers, staff_headers, bot):  # noqa: F811
    rule = "Reply to every ticket"
    import_kb(client, manager_headers)
    _settle()
    bot.replies = [429]
    question = {"question": "ticket handling rules"}
    res = client.post("/api/chatbot/ask", headers=staff_headers, json=question)
    assert res.status_code == 503 and "did not answer" in res.text and rule not in res.text
    res = client.post("/api/chatbot/ask/stream", headers=staff_headers, json=question)
    assert _events(res)[-1][0] == "error" and rule not in res.text
    sources = [{"ref": "KB1", "title": "Rules", "text": rule, "internal": True},
               {"ref": "KB2", "title": "Guide", "text": "Ask a colleague.", "internal": False}]
    plan = chatbot._Plan([], {}, sources, False, "")
    quoted = chatbot._built_in(plan, openai_api.ServiceError("HTTP 429", 429))
    assert "KB2" in quoted and "KB1" not in quoted and rule not in quoted  # the best one staff may read


@pytest.mark.parametrize("settings", [
    {"chat_key": "", "chat_endpoint": ""},  # no model set up
    {"chat_api": "openai", "chat_endpoint": "http://localhost:11434/v1", "chat_model": ""},  # settings incomplete
])
def test_without_a_model_a_staff_only_article_is_only_for_support_staff(
    client, manager_headers, engineer_headers, staff_headers, monkeypatch, settings  # noqa: F811
):
    for name, value in settings.items():
        monkeypatch.setattr(get_settings(), name, value)
    import_kb(client, manager_headers)
    _settle()
    question, rule = {"question": "ticket handling rules"}, "Reply to every ticket"
    res = client.post("/api/chatbot/ask", headers=staff_headers, json=question)
    assert res.json()["data"] == {"answer": chatbot.no_answer(), "sources": []}
    assert rule not in client.post("/api/chatbot/ask/stream", headers=staff_headers, json=question).text
    for path in ("ask", "ask/stream"):
        text = client.post(f"/api/chatbot/{path}", headers=engineer_headers, json=question).text
        assert rule in text and "(internal, for IT support staff)" in text
    # an article for everybody is quoted to everybody, and is not called internal
    text = client.post("/api/chatbot/ask", headers=staff_headers, json=PRINTER).text
    assert "KB0000001" in text and "(internal" not in text


@pytest.mark.parametrize("status", [404, 500])
def test_a_wrong_address_or_model_is_not_a_missing_article(client, manager_headers, bot, caplog, status):
    import_kb(client, manager_headers)
    _settle()
    bot.replies = [status]
    figures = {"question": "top 5 last week"}
    res = client.post("/api/chatbot/ask", headers=manager_headers, json=figures)
    assert res.status_code == 503 and "did not answer" in res.text
    assert _events(client.post("/api/chatbot/ask/stream", headers=manager_headers, json=figures))[-1][0] == "error"
    assert f"HTTP {status}" in caplog.text
    bot.replies = [status, said("Bring it in. [KB0000001]")]  # some refuse tools this way
    data = client.post("/api/chatbot/ask", headers=manager_headers, json=PRINTER).json()["data"]
    assert data["answer"] == "Bring it in. [KB0000001]"


def test_the_call_after_a_tools_refusal_shares_the_time_limit(client, manager_headers, bot, monkeypatch):
    monkeypatch.setattr(openai_api, "LIMIT", 1.0)
    import_kb(client, manager_headers)
    _settle()

    def slowly(status, text=""):
        def reply(handler):
            time.sleep(0.7)
            handler.send_response(status)
            handler.send_header("Content-Length", str(len(text)))
            handler.end_headers()
            handler.wfile.write(text.encode())
        return reply

    bot.replies = [slowly(400), slowly(200, json.dumps(said("Too late")))]
    data = client.post("/api/chatbot/ask", headers=manager_headers, json=PRINTER).json()["data"]
    assert data["answer"].startswith("The AI service did not answer")


def test_a_model_without_tools_still_answers_managers(client, manager_headers, bot, caplog):
    import_kb(client, manager_headers)
    _settle()
    bot.replies = [400, said("Bring it in. [KB0000001]")]
    data = client.post("/api/chatbot/ask", headers=manager_headers, json=PRINTER).json()["data"]
    assert data["answer"] == "Bring it in. [KB0000001]"
    assert "tools" in bot.calls[0]["body"] and "tools" not in bot.calls[1]["body"]
    assert "refused the figures tools (HTTP 400)" in caplog.text and KEY not in caplog.text


@pytest.mark.parametrize("status", [400, 422, 501])
def test_refused_figures_are_not_a_missing_article(client, manager_headers, bot, status):
    import_kb(client, manager_headers)
    _settle()
    bot.replies = [status]
    figures = {"question": "top 5 last week"}
    refused = ("The AI service refused the request for ticket figures. "
               "For ticket figures, open the Ticket Analyser.")
    assert client.post("/api/chatbot/ask", headers=manager_headers, json=figures).json()["data"]["answer"] == refused
    events = _events(client.post("/api/chatbot/ask/stream", headers=manager_headers, json=figures))
    assert [d["text"] for e, d in events if e == "delta"] == [refused] and events[-1][0] == "done"


def test_the_azure_chatbot_fails_as_it_did(client, manager_headers, engineer_headers, monkeypatch):
    import httpx

    s = get_settings()
    for name, value in {"chat_api": "openai", "chat_endpoint": AZURE, "chat_key": KEY,
                        "chat_model": "gpt"}.items():
        monkeypatch.setattr(s, name, value)

    def down(*_, **__):
        raise httpx.ConnectError("down")

    monkeypatch.setattr(chat.httpx, "post", down)
    monkeypatch.setattr(chat.httpx, "stream", down)
    import_kb(client, manager_headers)
    _settle()
    assert client.post("/api/chatbot/ask", headers=engineer_headers, json=PRINTER).status_code == 503
    events = _events(client.post("/api/chatbot/ask/stream", headers=engineer_headers, json=PRINTER))
    assert events[-1] == ("error", {"message": "The AI service stopped answering. Try again."})


# ---------- settings ----------


def test_the_keys_are_not_in_the_settings_repr():
    s = Settings(ai_api_key=KEY, chat_key=KEY, azure_openai_key=KEY)
    assert KEY not in repr(s) + str(s)


GOOD = {"ai_provider": "openai", "ai_base_url": "http://localhost:11434/v1", "ai_model": "m"}


@pytest.mark.parametrize("change, named", [
    ({"ai_base_url": ""}, "AI_BASE_URL"), ({"ai_model": " "}, "AI_MODEL"),
    ({"ai_base_url": "localhost:11434/v1"}, "AI_BASE_URL"), ({"ai_base_url": "http://[bad/v1"}, "AI_BASE_URL"),
    ({"ai_provider": "gemini"}, "AI_PROVIDER"),
    ({"chat_api": "openai", "chat_endpoint": "http://localhost:11434/v1"}, "CHAT_MODEL"),
    ({"chat_api": "openai", "chat_endpoint": "localhost/v1", "chat_model": "m"}, "CHAT_ENDPOINT"),
    ({"chat_api": "openai", "chat_endpoint": "http://localhost:11434", "chat_model": "m"}, "openai-plain"),
    ({"chat_api": "openai-plain", "chat_endpoint": "https://api.example.com"}, "CHAT_MODEL"),
    ({"chat_api": "OpenAI", "chat_endpoint": "http://localhost:11434/v1", "chat_model": "m"}, "CHAT_API"),
    ({"chat_endpoint": "http://localhost:11434/v1", "chat_model": "m", "chat_key": ""}, "CHAT_KEY"),
    ({"chat_endpoint": "https://api.example.com/v1", "chat_model": "m"}, "CHAT_API=anthropic"),
    ({"chat_endpoint": "https://api.example.com/v1beta/openai/", "chat_model": "m"}, "CHAT_API=anthropic"),
    ({"ai_provider": "azure"}, "AZURE_OPENAI_KEY"),
])
def test_wrong_settings_are_named(change, named):
    problems = Settings(**{**GOOD, "ai_api_key": KEY, "chat_key": KEY, **change}).ai_problems()
    assert len(problems) == 1 and named in problems[0] and KEY not in problems[0]


def test_right_settings_report_nothing():
    azure = {"chat_api": "openai", "chat_endpoint": AZURE, "chat_key": "k"}
    for values in ({}, GOOD, azure, {"ai_provider": "azure", "azure_openai_key": "k"},
                   {"chat_endpoint": AZURE, "chat_key": "k", "chat_model": "m"}):
        assert Settings(**values).ai_problems() == []


def test_the_app_starts_says_what_is_missing_and_uses_the_built_in_version(engine, monkeypatch, caplog):
    from fastapi.testclient import TestClient

    import app.db as db_module
    from sqlalchemy.orm import sessionmaker

    monkeypatch.setattr(db_module, "engine", engine)
    monkeypatch.setattr(db_module, "SessionLocal", sessionmaker(bind=engine))
    monkeypatch.setattr(get_settings(), "ai_provider", "openai")
    monkeypatch.setattr(get_settings(), "ai_api_key", KEY)
    with caplog.at_level(logging.WARNING), TestClient(create_app()) as c:
        assert c.get("/api/health").status_code == 200
    assert "AI_BASE_URL" in caplog.text and "AI_MODEL" in caplog.text and KEY not in caplog.text
    assert isinstance(get_provider(), LocalProvider)
