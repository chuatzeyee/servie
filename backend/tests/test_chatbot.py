"""IT help chatbot: the knowledge-base export is culled and imported, tickets' resolution notes are
read and scrubbed, and questions are answered from the matching sources (app.kb, routes/chatbot)."""

import io
import json
import threading
from dataclasses import replace
from datetime import date

import openpyxl
import pytest

from app import org_profile, starter
from app.kb import Index, Passage, cull, html_to_text, scrub
from app.routes import chatbot
from tests.ticket_fixtures import XLSX

SELF_HELP, INTERNAL, OTHER = "a" * 32, "b" * 32, "c" * 32  # sys_ids of knowledge bases
AZURE = "https://<resource>.services.ai.azure.com"  # never called: the tests stand in for it


def record(number, title, body, kb=SELF_HELP, state="published", latest="true", valid_to="2100-01-01"):
    # as a browser saves the export: titles unescaped, bodies in CDATA
    return (
        f"<kb_knowledge>\n<active>true</active>\n<kb_knowledge_base>{kb}</kb_knowledge_base>\n"
        f"<latest>{latest}</latest>\n<number>{number}</number>\n<short_description>{title}</short_description>\n"
        f"<sys_updated_on>2026-05-10 03:22:11</sys_updated_on>\n<text>\n<![CDATA[ {body} ]]>\n</text>\n"
        f"<valid_to>{valid_to}</valid_to>\n<workflow_state>{state}</workflow_state>\n</kb_knowledge>\n"
    )


AUTH_BODY = (
    "<p>Re-setup Microsoft Authenticator for a new phone</p><ol><li>Open https://aka.ms/mfasetup</li>"
    "<li>Add the account &amp; scan the QR code</li></ol><img src='x.png'>"
)
EXPORT = "<xml>\n" + "".join([
    record("KB0000002", "Setup Microsoft Authenticator for M365", AUTH_BODY),
    record("KB0000001", "Unlock the Label printer", "<p>Bring the locked printer to the IT desk with its cable.</p>"),
    record("KB0000003", "Ticket handling", "<p>Reply to every ticket.</p>", kb=INTERNAL),
    record("KB0000004", "Meeting rooms", "<p>Book the meeting room first.</p>", kb=OTHER),
    record("KB0000005", "Old VPN guide", "<p>Use the old VPN client for remote access.</p>", valid_to="2025-01-31"),
    record("KB0000006", "Draft printer guide", "<p>Printer steps being written.</p>", state="draft"),
    record("KB0000007", "Superseded guide", "<p>An earlier version of a guide.</p>", latest="false"),
    record("KB0000008", "Screenshot only", "<p><img src='a.png'></p>"),
]) + "</xml>"


def _settle():
    """Wait for any background index refresh, so tests do not race it."""
    for t in threading.enumerate():
        if t.name == "chatbot-index":
            t.join(timeout=10)


@pytest.fixture(autouse=True)
def _fresh_index(monkeypatch):
    monkeypatch.setattr(starter, "KNOWLEDGE_BASES", {SELF_HELP: "Help articles", INTERNAL: starter.STAFF_KNOWLEDGE_BASE})
    chatbot._state.update(key=None, index=None, tickets=0, busy=False)
    yield
    _settle()
    chatbot._state.update(key=None, index=None, tickets=0, busy=False)


@pytest.fixture()
def ticket_system(monkeypatch):
    """The organisation has a ticket system to link back to; a starter install has none."""
    monkeypatch.setattr(org_profile, "_profile", replace(org_profile.get_profile(), ticket_system_url="https://desk.example.com"))


def import_kb(client, headers, content=EXPORT, name="kb.xml", **said):
    return client.post("/api/chatbot/kb", headers=headers, files={"file": (name, content.encode(), "text/xml")}, data=said)


def test_cull_keeps_published_current_articles_in_the_chosen_knowledge_bases():
    culled = cull(EXPORT, date(2026, 10, 22))
    assert [a.number for a in culled.articles] == ["KB0000002", "KB0000001", "KB0000003"]
    assert culled.dropped == {"other knowledge base": 1, "expired": 1, "not published": 1, "older version": 1, "no text": 1}
    auth = culled.articles[0]
    assert auth.knowledge_base == "Help articles" and culled.articles[2].knowledge_base == "Support staff only"
    assert auth.has_images and auth.title == "Setup Microsoft Authenticator for M365"
    assert "- Add the account & scan the QR code" in auth.body  # list items on their own lines, entities decoded
    assert culled.articles[1].title == "Unlock the Label printer"


@pytest.mark.parametrize("piece", ["<kb_knowledge>", "<kb_knowledge><text>", "<text>", "<![CDATA["])
def test_a_file_of_opening_tags_is_read_at_once(piece):
    import time

    start = time.process_time()
    many = piece * (2 * 1024 * 1024 // len(piece))
    cull(many, date(2026, 11, 1))
    cull(f"<kb_knowledge>{many}</kb_knowledge>", date(2026, 11, 1))
    assert time.process_time() - start < 5


def test_escaped_html_bodies_become_text():
    assert html_to_text("&lt;p&gt;Step one&lt;/p&gt;&lt;p&gt;Step two&lt;/p&gt;") == "Step one\n\nStep two"
    assert html_to_text("<p>\u00b7 Insert the paper</p>") == "- Insert the paper"  # typed bullets become dashes


def test_scrub_removes_contacts_and_the_people_on_the_ticket():
    text = "Alice Tan (alice@example.com, +44 20 7946 0958) lost her card; Tan reset it. Desk (202) 555-0147"
    out = scrub(text, ["Alice Tan", "Bob Lim"])
    for leaked in ("Alice", "Tan", "alice@", "7946", "555"):
        assert leaked not in out
    assert "[email]" in out and "[phone]" in out and "[name]" in out


def test_search_ranks_by_keywords_and_weighs_titles():
    index = Index([
        Passage("kb", "KB1", "KVM switch between two PCs", "Press the button twice."),
        Passage("kb", "KB2", "Printer setup", "Use the KVM cable only if told to."),
        Passage("kb", "KB3", "Leave application", "Apply in HR portal."),
    ])
    assert [p.ref for p in index.search("how to switch KVM")] == ["KB1", "KB2"]
    assert index.search("weather today") == []
    assert index.search("can I eat lunch beside the KVM") == []  # one shared word is not a match


def test_only_managers_import_and_the_import_replaces_the_articles(client, manager_headers, engineer_headers):
    assert import_kb(client, engineer_headers).status_code == 403
    assert import_kb(client, manager_headers, name="kb.xlsx").status_code == 400
    assert import_kb(client, manager_headers, content="<xml></xml>").status_code == 400
    res = import_kb(client, manager_headers)
    assert res.status_code == 201
    assert res.json()["data"]["kept"] == 3
    status = client.get("/api/chatbot/status", headers=engineer_headers).json()["data"]
    assert status["articles"] == 3 and status["knowledge_bases"] == {"Help articles": 2, "Support staff only": 1}
    assert status["can_import"] is False and status["imported_at"]
    import_kb(client, manager_headers, content="<xml>" + record("KB0000002", "Authenticator", AUTH_BODY) + "</xml>")
    assert client.get("/api/chatbot/status", headers=engineer_headers).json()["data"]["articles"] == 1


def test_ask_answers_from_the_matching_articles_and_cites_them(client, manager_headers, engineer_headers, ticket_system):
    import_kb(client, manager_headers)
    res = client.post("/api/chatbot/ask", headers=engineer_headers, json={"question": "My label printer is locked"})
    data = res.json()["data"]
    assert res.status_code == 200
    assert data["sources"][0]["ref"] == "KB0000001"
    assert data["sources"][0]["url"].endswith("/kb_view.do?sysparm_article=KB0000001")
    assert "KB0000001" in data["answer"]  # the local provider quotes the best match


def test_ask_without_a_match_says_so_without_the_model(client, manager_headers, engineer_headers):
    import_kb(client, manager_headers)
    data = client.post("/api/chatbot/ask", headers=engineer_headers, json={"question": "lunch menu"}).json()["data"]
    assert data == {"answer": chatbot.no_answer(), "sources": []}


def test_ask_validates_its_input(client, engineer_headers):
    assert client.post("/api/chatbot/ask", headers=engineer_headers, json={"question": "  "}).status_code == 422
    too_long = {"question": "x" * 1001}
    assert client.post("/api/chatbot/ask", headers=engineer_headers, json=too_long).status_code == 422
    assert client.post("/api/chatbot/ask", json={"question": "hi"}).status_code == 401


def _incidents_with_notes() -> io.BytesIO:
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.append(["Number", "Opened", "Caller", "Description", "State", "Assigned to", "Resolution notes", "Resolution code"])
    ws.append(["INC900", "01/06/2026 09:00:00", "Alice Tan", "Outlook keeps asking for password", "Closed", "Bob Lim",
               "Cleared cached credentials in Credential Manager; Alice Tan confirmed on +44 20 7946 0958. "
               "Same fix as INC0099999.", "Solved"])
    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return buf


def test_resolution_notes_are_uploaded_and_answer_questions_without_personal_data(client, manager_headers, engineer_headers):
    up = client.post("/api/tickets/upload", headers=manager_headers, files={"file": ("inc.xlsx", _incidents_with_notes(), XLSX)})
    assert up.status_code == 201
    data = client.post("/api/chatbot/ask", headers=engineer_headers, json={"question": "Outlook asks for my password"}).json()["data"]
    assert client.get("/api/chatbot/status", headers=engineer_headers).json()["data"]["tickets"] == 1  # counted by the index
    assert data["sources"] == [{"kind": "ticket", "ref": "INC900", "title": "Outlook keeps asking for password",
                                "url": None, "has_images": False}]
    assert "Credential Manager" in data["answer"]
    assert "Alice" not in data["answer"] and "9123" not in data["answer"]


def test_a_short_follow_up_uses_the_question_before_it_but_a_new_topic_does_not(client, manager_headers, engineer_headers):
    import_kb(client, manager_headers)
    history = [{"role": "user", "content": "My label printer is locked"}, {"role": "assistant", "content": "Bring it in."}]
    ask = lambda q: client.post("/api/chatbot/ask", headers=engineer_headers, json={"question": q, "history": history}).json()["data"]
    assert [s["ref"] for s in ask("and the other one?")["sources"]] == ["KB0000001"]
    assert ask("can I eat lunch at my desk today")["sources"] == []


class _Reply:
    def __init__(self, body):
        self.body = body

    def raise_for_status(self):
        return None

    def json(self):
        return self.body


def _capture(monkeypatch, body):
    from app.ai import chat
    from app.config import get_settings

    sent = {}

    def post(url, headers, json, timeout):
        sent.update(url=url, headers=headers, json=json)
        return _Reply(body)

    monkeypatch.setattr(chat.httpx, "post", post)
    return chat, get_settings(), sent


SOURCES = [{"ref": "KB0000010", "title": "How to Use Local Admin", "text": "Use LAPS.", "internal": True}]


def test_claude_gets_the_messages_api_with_internal_sources_marked(monkeypatch):
    chat, settings, sent = _capture(monkeypatch, {"content": [{"type": "text", "text": "Raise a ticket. [KB0000010]"}]})
    monkeypatch.setattr(settings, "chat_key", "k")
    monkeypatch.setattr(settings, "chat_api", "anthropic")
    monkeypatch.setattr(settings, "chat_endpoint", AZURE + "/")
    monkeypatch.setattr(settings, "chat_model", "chat-claude")
    history = [{"role": "user", "content": "hi"}, {"role": "assistant", "content": "hello"}]
    assert chat.answer("admin password?", history, SOURCES) == "Raise a ticket. [KB0000010]"
    assert sent["url"] == AZURE + "/anthropic/v1/messages"
    assert sent["headers"]["x-api-key"] == "k" and sent["json"]["model"] == "chat-claude"
    assert sent["json"]["messages"][-1] == {"role": "user", "content": "admin password?"}
    assert "[KB0000010] (internal) How to Use Local Admin" in sent["json"]["system"]
    assert "temperature" not in sent["json"]  # Claude 5.5 refuses it


def test_gpt_gets_the_v1_chat_completions_api(monkeypatch):
    chat, settings, sent = _capture(monkeypatch, {"choices": [{"message": {"content": " Steps. "}}]})
    monkeypatch.setattr(settings, "chat_key", "k")
    monkeypatch.setattr(settings, "chat_api", "openai")
    monkeypatch.setattr(settings, "chat_endpoint", AZURE)
    monkeypatch.setattr(settings, "chat_model", "gpt-4.1-mini")
    assert chat.answer("q", [], SOURCES) == "Steps."
    assert sent["url"] == AZURE + "/openai/v1/chat/completions"
    assert sent["json"]["messages"][0]["role"] == "system" and sent["json"]["messages"][-1]["content"] == "q"


TOOLS_STUB = [{"name": "ticket_summary", "description": "Aggregate ticket figures.",
               "parameters": {"type": "object", "properties": {}, "required": []}}]


def _scripted(monkeypatch, bodies):
    """Like _capture, but returns one scripted body per call, in order, and records every body sent."""
    from app.ai import chat
    from app.config import get_settings

    sent, replies = [], list(bodies)

    def post(url, headers, json, timeout):
        sent.append(json)
        return _Reply(replies.pop(0))

    monkeypatch.setattr(chat.httpx, "post", post)
    return chat, get_settings(), sent


def test_claude_tool_loop_runs_the_tool_and_returns_the_final_text(monkeypatch):
    chat, settings, calls = _scripted(monkeypatch, [
        {"content": [{"type": "tool_use", "id": "t1", "name": "ticket_summary",
                      "input": {"date_from": "2026-11-03", "date_to": "2026-11-09"}}]},
        {"content": [{"type": "text", "text": "12 tickets [no refs]"}]},
    ])
    monkeypatch.setattr(settings, "chat_key", "k")
    monkeypatch.setattr(settings, "chat_api", "anthropic")
    monkeypatch.setattr(settings, "chat_endpoint", AZURE + "/")
    monkeypatch.setattr(settings, "chat_model", "chat-claude")
    ran = []
    text = chat.answer_with_tools(
        "top 5 last week", [], [], "BRIEF", TOOLS_STUB,
        lambda n, a: ran.append((n, a)) or {"total": 12},
    )
    assert text == "12 tickets [no refs]"
    assert ran == [("ticket_summary", {"date_from": "2026-11-03", "date_to": "2026-11-09"})]
    first, second = calls
    assert first["tools"][0]["input_schema"] == TOOLS_STUB[0]["parameters"] and "BRIEF" in first["system"]
    assert second["messages"][-1]["content"][0] == {
        "type": "tool_result", "tool_use_id": "t1", "content": '{"total": 12}',
    }


def test_gpt_tool_loop_parses_string_arguments_and_replies_with_tool_messages(monkeypatch):
    chat, settings, calls = _scripted(monkeypatch, [
        {"choices": [{"message": {"role": "assistant", "content": None, "refusal": None, "tool_calls": [
            {"id": "c1", "type": "function", "function": {
                "name": "ticket_summary",
                "arguments": '{"date_from": "2026-11-03", "date_to": "2026-11-09"}',
            }},
        ]}}]},
        {"choices": [{"message": {"content": "12 tickets [no refs]"}}]},
    ])
    monkeypatch.setattr(settings, "chat_key", "k")
    monkeypatch.setattr(settings, "chat_api", "openai")
    monkeypatch.setattr(settings, "chat_endpoint", AZURE)
    monkeypatch.setattr(settings, "chat_model", "gpt-4.1-mini")
    ran = []
    text = chat.answer_with_tools(
        "top 5 last week", [], [], "BRIEF", TOOLS_STUB,
        lambda n, a: ran.append((n, a)) or {"total": 12},
    )
    assert text == "12 tickets [no refs]"
    assert ran == [("ticket_summary", {"date_from": "2026-11-03", "date_to": "2026-11-09"})]
    first, second = calls
    assert first["tools"][0]["function"]["parameters"] == TOOLS_STUB[0]["parameters"]
    assistant_turn, tool_turn = second["messages"][-2], second["messages"][-1]
    assert set(assistant_turn) == {"role", "content", "tool_calls"}  # no response-only fields (e.g. refusal)
    assert tool_turn == {"role": "tool", "tool_call_id": "c1", "content": '{"total": 12}'}


CLAUDE_TOOL_CALL = {"content": [{"type": "tool_use", "id": "t1", "name": "ticket_summary", "input": {}}]}


def test_the_tool_loop_stops_after_five_rounds(monkeypatch):
    chat, settings, calls = _scripted(monkeypatch, [CLAUDE_TOOL_CALL] * 10)
    monkeypatch.setattr(settings, "chat_key", "k")
    monkeypatch.setattr(settings, "chat_api", "anthropic")
    monkeypatch.setattr(settings, "chat_endpoint", AZURE)
    monkeypatch.setattr(settings, "chat_model", "chat-claude")
    with pytest.raises(chat.ChatError):
        chat.answer_with_tools("q", [], [], "", TOOLS_STUB, lambda n, a: {"ok": True})
    assert len(calls) == chat.MAX_TOOL_ROUNDS
    # the last round may not call a tool: the model must answer (it still sees the tool set it used)
    assert all("tool_choice" not in body for body in calls[:-1])
    assert calls[-1]["tool_choice"] == {"type": "none"} and calls[-1]["tools"] == calls[0]["tools"]


def chat_rounds() -> int:
    from app.ai import chat
    return chat.MAX_TOOL_ROUNDS


def test_the_last_tool_round_makes_claude_answer(monkeypatch):
    final = {"content": [{"type": "text", "text": "12 tickets"}]}
    chat, settings, calls = _scripted(monkeypatch, [CLAUDE_TOOL_CALL] * (chat_rounds() - 1) + [final])
    monkeypatch.setattr(settings, "chat_key", "k")
    monkeypatch.setattr(settings, "chat_api", "anthropic")
    monkeypatch.setattr(settings, "chat_endpoint", AZURE)
    monkeypatch.setattr(settings, "chat_model", "chat-claude")
    assert chat.answer_with_tools("q", [], [], "", TOOLS_STUB, lambda n, a: {"ok": True}) == "12 tickets"
    assert len(calls) == chat.MAX_TOOL_ROUNDS and calls[-1]["tool_choice"] == {"type": "none"}


def _gpt_call(arguments: str) -> dict:
    return {"choices": [{"message": {"role": "assistant", "content": None, "tool_calls": [
        {"id": "c1", "type": "function", "function": {"name": "ticket_summary", "arguments": arguments}},
    ]}}]}


def _gpt(monkeypatch, bodies):
    chat, settings, calls = _scripted(monkeypatch, bodies)
    monkeypatch.setattr(settings, "chat_key", "k")
    monkeypatch.setattr(settings, "chat_api", "openai")
    monkeypatch.setattr(settings, "chat_endpoint", AZURE)
    monkeypatch.setattr(settings, "chat_model", "gpt-4.1-mini")
    return chat, calls


def test_the_last_tool_round_makes_gpt_answer(monkeypatch):
    final = {"choices": [{"message": {"content": "12 tickets"}}]}
    chat, calls = _gpt(monkeypatch, [_gpt_call("{}")] * (chat_rounds() - 1) + [final])
    assert chat.answer_with_tools("q", [], [], "", TOOLS_STUB, lambda n, a: {"ok": True}) == "12 tickets"
    assert all("tool_choice" not in body for body in calls[:-1]) and calls[-1]["tool_choice"] == "none"


def test_gpt_empty_arguments_are_no_arguments(monkeypatch):
    chat, calls = _gpt(monkeypatch, [_gpt_call(""), {"choices": [{"message": {"content": "done"}}]}])
    ran = []
    assert chat.answer_with_tools("q", [], [], "", TOOLS_STUB, lambda n, a: ran.append(a) or {"ok": True}) == "done"
    assert ran == [{}]


def test_gpt_bad_json_arguments_go_back_as_that_call_s_error(monkeypatch):
    chat, calls = _gpt(monkeypatch, [_gpt_call('{"date_from": '), {"choices": [{"message": {"content": "sorry"}}]}])
    ran = []
    assert chat.answer_with_tools("q", [], [], "", TOOLS_STUB, lambda n, a: ran.append(a) or {"ok": True}) == "sorry"
    assert ran == []
    assert calls[-1]["messages"][-1] == {"role": "tool", "tool_call_id": "c1",
                                         "content": '{"error": "arguments were not valid JSON"}'}


def test_an_oversized_tool_result_is_cut_with_a_marker():
    from app.ai import chat
    text = chat._tool_result({"rows": "x" * (chat.MAX_TOOL_RESULT * 2)})
    assert len(text) <= chat.MAX_TOOL_RESULT and text.endswith(" [truncated]")
    assert chat._tool_result({"total": 12}) == '{"total": 12}'


def test_ticket_numbers_are_blanked_in_every_shape():
    fix = chatbot._fix_only("Problem: x\nResolution: See SCTASK0012345, PRB0001234, INC 0012345, inc-0012345 "
                            "and RITM0010001. Keep KB0000002.")
    assert fix == "See [ticket], [ticket], [ticket], [ticket] and [ticket]. Keep KB0000002."


def test_private_sources_reach_the_model_as_past_cases():
    from app.ai import chat
    ctx = chat._context([{"ref": "CASE1", "title": "x", "text": "Resolution: lifted port", "private": True}])
    assert ctx.startswith("[CASE1] (past case: use only the fix)") and "INC" not in ctx


def test_no_stats_has_the_refusal_copy_and_system_does_not():
    from app.ai import chat
    refusal = "I can help with your IT problem. For service desk figures, please ask the IT team."
    assert refusal in chat.no_stats() and refusal not in chat.system_prompt()


def test_new_tickets_reach_the_index_in_the_background_while_the_old_one_answers(client, manager_headers, engineer_headers):
    ask = lambda: client.post("/api/chatbot/ask", headers=engineer_headers, json={"question": "Outlook asks for my password"}).json()["data"]
    import_kb(client, manager_headers)
    _settle()
    assert ask()["sources"] == []  # built from the articles alone: nothing about Outlook passwords
    client.post("/api/tickets/upload", headers=manager_headers, files={"file": ("inc.xlsx", _incidents_with_notes(), XLSX)})
    assert ask()["sources"] == []  # the old index still answers, and a rebuild has started
    _settle()
    assert [s["ref"] for s in ask()["sources"]] == ["INC900"]


def _events(res) -> list[tuple[str, dict]]:
    out, event = [], None
    for line in res.text.splitlines():
        if line.startswith("event: "):
            event = line[7:]
        elif line.startswith("data: "):
            out.append((event, json.loads(line[6:])))
    return out


def test_the_stream_sends_sources_first_then_the_answer_in_pieces_then_what_it_cited(client, manager_headers, engineer_headers, ticket_system):
    import_kb(client, manager_headers)
    res = client.post("/api/chatbot/ask/stream", headers=engineer_headers, json={"question": "My label printer is locked"})
    assert res.status_code == 200 and res.headers["content-type"].startswith("text/event-stream")
    events = _events(res)
    kinds = [e for e, _ in events]
    assert kinds[0] == "sources" and kinds[-1] == "done" and "delta" in kinds
    first = events[0][1]
    assert first["sources"][0]["ref"] == "KB0000001" and first["sources"][0]["url"].endswith("sysparm_article=KB0000001")
    text = "".join(d["text"] for e, d in events if e == "delta")
    assert "KB0000001" in text  # without a model key it quotes the best source
    assert events[-1][1] == {"id": first["id"], "cited": ["KB0000001"], "matched": True}


def test_a_stream_with_no_match_says_so_and_is_logged_as_a_gap(client, manager_headers, engineer_headers):
    import_kb(client, manager_headers)
    events = _events(client.post("/api/chatbot/ask/stream", headers=engineer_headers, json={"question": "lunch menu today"}))
    assert [e for e, _ in events] == ["sources", "delta", "done"]
    assert events[1][1]["text"] == chatbot.no_answer() and events[2][1]["matched"] is False
    gaps = client.get("/api/chatbot/insights", headers=manager_headers).json()["data"]["gaps"]
    assert gaps[0]["question"] == "lunch menu today" and gaps[0]["reason"] == "no article"


def test_people_rate_only_their_own_answers_and_managers_see_the_insights(client, manager_headers, engineer_headers):
    import_kb(client, manager_headers)
    qid = _events(client.post("/api/chatbot/ask/stream", headers=engineer_headers, json={"question": "My label printer is locked"}))[0][1]["id"]
    assert client.post("/api/chatbot/feedback", headers=manager_headers, json={"id": qid, "rating": -1}).status_code == 404
    assert client.post("/api/chatbot/feedback", headers=engineer_headers, json={"id": qid, "rating": 2}).status_code == 422
    assert client.post("/api/chatbot/feedback", headers=engineer_headers, json={"id": qid, "rating": -1}).json()["data"]["rating"] == -1
    assert client.get("/api/chatbot/insights", headers=engineer_headers).status_code == 403
    data = client.get("/api/chatbot/insights", headers=manager_headers).json()["data"]
    assert (data["questions"], data["matched"], data["not_helpful"], data["helpful"]) == (1, 1, 1, 0)
    assert data["gaps"][0]["reason"] == "not helpful"
    assert data["top_sources"] == [{"ref": "KB0000001", "title": "Unlock the Label printer", "count": 1}]
    assert "user" not in json.dumps(data["gaps"])  # no names


def test_the_model_reads_each_match_with_its_neighbouring_passages():
    parts = [Passage("kb", "KB1", "Long guide", f"step {i}") for i in range(5)] + [Passage("kb", "KB2", "Other", "x")]
    index = Index(parts)
    ctx = index.context([parts[2], parts[5]])
    assert [(p.ref, p.text) for p in ctx] == [("KB1", "step 1\nstep 2\nstep 3"), ("KB2", "x")]
    assert index.context([parts[0]], per_source=8)[0].text == "step 0\ns"  # capped


def test_questions_older_than_ninety_days_are_deleted(client, manager_headers, engineer_headers, db_session):
    from datetime import datetime, timedelta, timezone

    from app.models import ChatQuestion

    db_session.add(ChatQuestion(question="very old", created_at=datetime.now(timezone.utc) - timedelta(days=chatbot.KEEP_DAYS + 1)))
    db_session.add(ChatQuestion(question="recent", created_at=datetime.now(timezone.utc) - timedelta(days=5)))
    db_session.commit()
    import_kb(client, manager_headers)
    client.post("/api/chatbot/ask/stream", headers=engineer_headers, json={"question": "lunch menu"})
    db_session.expire_all()
    left = sorted(q.question for q in db_session.query(ChatQuestion).all())
    assert left == ["lunch menu", "recent"]


def test_raise_a_ticket_opens_the_ticket_system_s_incident_form_once_it_is_configured(client, engineer_headers, monkeypatch, ticket_system):
    from app.config import get_settings
    assert client.get("/api/chatbot/status", headers=engineer_headers).json()["data"]["ticket_form"] is None
    monkeypatch.setattr(get_settings(), "servicenow_incident_item", "abc123")
    form = client.get("/api/chatbot/status", headers=engineer_headers).json()["data"]["ticket_form"]
    assert form == {"url": "https://desk.example.com/sp?id=sc_cat_item&sys_id=abc123", "field": "comments"}


def test_without_a_ticket_system_nothing_links_back_to_one(client, manager_headers, engineer_headers, monkeypatch):
    from app.config import get_settings
    monkeypatch.setattr(get_settings(), "servicenow_incident_item", "abc123")
    import_kb(client, manager_headers)
    status = client.get("/api/chatbot/status", headers=engineer_headers).json()["data"]
    assert (status["servicenow_url"], status["ticket_form"]) == ("", None)
    asked = client.post("/api/chatbot/ask", headers=engineer_headers, json={"question": "My label printer is locked"})
    assert asked.json()["data"]["sources"][0]["url"] is None


# ---------- who gets what: ticket privacy for staff, ticket figures for admins ----------

PROBLEM = "keeps asking"  # from the fixture ticket's description, which staff must never see
TICKETS_QUESTION = {"question": "Outlook asks for my password"}  # matches only the fixture ticket


def _upload_tickets(client, manager_headers):
    res = client.post("/api/tickets/upload", headers=manager_headers, files={"file": ("inc.xlsx", _incidents_with_notes(), XLSX)})
    assert res.status_code == 201


def _hide_tickets(db, email):
    from app.models import User, UserOverride

    user = db.query(User).filter_by(email=email).one()
    db.add(UserOverride(user_id=user.id, module="tickets", level="hidden", scope=None))
    db.commit()


@pytest.fixture()
def staff_headers(client, db_session):
    from tests.conftest import auth_headers

    headers = auth_headers(client, db_session, "staff@example.com")
    _hide_tickets(db_session, "staff@example.com")
    return headers


def _keyed(monkeypatch):
    from app.config import get_settings

    settings = get_settings()
    monkeypatch.setattr(settings, "chat_key", "k")
    monkeypatch.setattr(settings, "chat_api", "anthropic")
    monkeypatch.setattr(settings, "chat_endpoint", AZURE)
    monkeypatch.setattr(settings, "chat_model", "chat-claude")


class _Streamed:
    def __init__(self, text):
        self.status_code = 200
        self.text = text

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def iter_lines(self):
        yield "data: " + json.dumps({"type": "content_block_delta", "delta": {"type": "text_delta", "text": self.text}})


def _fake_model(monkeypatch, text):
    """CHAT_KEY on, and the model (streamed or not) replies with `text`; returns every request body sent."""
    from app.ai import chat

    _keyed(monkeypatch)
    sent = []

    def post(url, headers, json, timeout):
        sent.append(json)
        return _Reply({"content": [{"type": "text", "text": text}]})

    def stream(method, url, headers, json, timeout):
        sent.append(json)
        return _Streamed(text)

    monkeypatch.setattr(chat.httpx, "post", post)
    monkeypatch.setattr(chat.httpx, "stream", stream)
    return sent


def test_staff_without_a_key_never_get_a_ticket_quoted(client, manager_headers, staff_headers):
    _upload_tickets(client, manager_headers)
    raw = client.post("/api/chatbot/ask/stream", headers=staff_headers, json=TICKETS_QUESTION).text
    assert "INC" not in raw and PROBLEM not in raw and "Credential Manager" not in raw
    assert chatbot.no_answer() in raw
    data = client.post("/api/chatbot/ask", headers=staff_headers, json=TICKETS_QUESTION).json()["data"]
    assert data == {"answer": chatbot.no_answer(), "sources": []}


def test_staff_never_receive_ticket_numbers_or_problem_text(client, manager_headers, staff_headers, monkeypatch):
    _upload_tickets(client, manager_headers)
    sent = _fake_model(monkeypatch, "[CASE1] restart the printer")
    res = client.post("/api/chatbot/ask/stream", headers=staff_headers, json=TICKETS_QUESTION)
    raw = res.text
    assert "INC" not in raw and PROBLEM not in raw
    events = _events(res)
    assert events[0][1]["sources"] == [{"kind": "case", "ref": "CASE1", "title": "Based on a past resolved case",
                                        "url": None, "has_images": False}]
    assert events[-1][1]["cited"] == ["CASE1"]
    # the model reads the fix as a past case, without the ticket number
    system = sent[-1]["system"]
    assert "[CASE1] (past case: use only the fix)" in system and "INC900" not in system
    assert PROBLEM not in system and "Cleared cached credentials" in system  # the fix, never the problem

    data = client.post("/api/chatbot/ask", headers=staff_headers, json=TICKETS_QUESTION).json()["data"]
    assert "INC" not in json.dumps(data) and PROBLEM not in json.dumps(data)
    assert data["answer"] == "[CASE1] restart the printer"
    assert data["sources"] == events[0][1]["sources"]


def test_tickets_switched_off_are_never_searched(client, admin_headers, staff_headers, monkeypatch):
    # enough tickets to fill every place among the sources, and an article that matches less well
    _upload_tickets(client, admin_headers)
    import_kb(client, admin_headers, content="<xml>" + record(
        "KB0000012", "Sign-in prompts", f"<p>{'General advice for staff laptops. ' * 20}If Outlook wants a password, restart it.</p>") + "</xml>")
    _settle()
    monkeypatch.setattr(chatbot, "TOP_PASSAGES", 1)
    sent = _fake_model(monkeypatch, "Restart it.")
    client.patch("/api/settings", json={"modules_off": ["tickets"]}, headers=admin_headers)
    for headers in (admin_headers, staff_headers):
        data = client.post("/api/chatbot/ask", headers=headers, json=TICKETS_QUESTION).json()["data"]
        events = _events(client.post("/api/chatbot/ask/stream", headers=headers, json=TICKETS_QUESTION))
        for sources in (data["sources"], events[0][1]["sources"]):
            assert [s["ref"] for s in sources] == ["KB0000012"]
    assert len(sent) == 4
    assert "Cleared cached credentials" not in json.dumps(sent) and "INC900" not in json.dumps(sent)


def test_staff_log_keeps_the_real_ticket_ref(client, manager_headers, staff_headers, monkeypatch, db_session):
    from app.models import ChatQuestion

    _upload_tickets(client, manager_headers)
    _fake_model(monkeypatch, "[CASE1] restart the printer")
    qid = _events(client.post("/api/chatbot/ask/stream", headers=staff_headers, json=TICKETS_QUESTION))[0][1]["id"]
    db_session.expire_all()
    assert db_session.get(ChatQuestion, qid).cited == "INC900"


def test_engineers_with_tickets_access_still_see_ticket_numbers(client, manager_headers, engineer_headers, monkeypatch):
    _upload_tickets(client, manager_headers)
    _fake_model(monkeypatch, "Clear the cached credentials. [INC900]")
    events = _events(client.post("/api/chatbot/ask/stream", headers=engineer_headers, json=TICKETS_QUESTION))
    assert events[0][1]["sources"] == [{"kind": "ticket", "ref": "INC900", "title": "Outlook keeps asking for password",
                                        "url": None, "has_images": False}]
    assert events[-1][1]["cited"] == ["INC900"]


def test_staff_and_engineers_never_get_the_stats_tools(client, manager_headers, staff_headers, engineer_headers, monkeypatch):
    from app.ai import chat

    import_kb(client, manager_headers)
    _settle()  # the background rebuild shares the test database's one connection
    sent = _fake_model(monkeypatch, "Bring it in. [KB0000001]")
    for headers in (staff_headers, engineer_headers):
        client.post("/api/chatbot/ask", headers=headers, json={"question": "My label printer is locked"})
        client.post("/api/chatbot/ask/stream", headers=headers, json={"question": "My label printer is locked"})
    assert len(sent) == 4
    for body in sent:
        assert "tools" not in body and chat.no_stats() in body["system"]


def test_admins_get_figures_even_when_no_article_matches(client, manager_headers, monkeypatch, db_session, set_profile):
    from app.ai import chat
    from app.chat_stats import tools
    from app.models import ChatQuestion

    set_profile(timezone="Asia/Manila")
    _keyed(monkeypatch)
    calls = []

    def answer_with_tools(question, history, sources, extra_system, tools, run, until):
        calls.append({"question": question, "sources": sources, "extra_system": extra_system, "tools": tools,
                      "ran": run("ticket_summary", {"date_from": "2026-11-02", "date_to": "2026-11-08"})})
        return "There were 3 tickets"

    monkeypatch.setattr(chat, "answer_with_tools", answer_with_tools)
    res = client.post("/api/chatbot/ask/stream", headers=manager_headers, json={"question": "top 5 issues last week"})
    events = _events(res)
    assert [e for e, _ in events] == ["sources", "delta", "done"] and events[1][1]["text"] == "There were 3 tickets"
    assert events[2][1]["matched"] is True
    call = calls[0]
    assert call["question"] == "top 5 issues last week" and call["sources"] == [] and call["tools"] == tools()
    assert "Manila time" in call["extra_system"] and chat.no_stats() not in call["extra_system"]
    assert "error" not in call["ran"]  # the tool runs on its own session, after the request's has closed
    db_session.expire_all()
    assert db_session.get(ChatQuestion, events[0][1]["id"]).matched is True

    data = client.post("/api/chatbot/ask", headers=manager_headers, json={"question": "top 5 issues last week"}).json()["data"]
    assert data == {"answer": "There were 3 tickets", "sources": []}


def test_stats_need_tickets_view_too(client, manager_headers, admin_headers, monkeypatch, db_session):
    from app.app_settings import set_setting

    import_kb(client, manager_headers)
    _settle()  # the background rebuild shares the test database's one connection
    sent = _fake_model(monkeypatch, "Bring it in. [KB0000001]")

    def ask(headers):
        return client.post("/api/chatbot/ask", headers=headers, json={"question": "My label printer is locked"})

    _hide_tickets(db_session, "manager@example.com")
    assert ask(manager_headers).status_code == 200
    set_setting(db_session, "modules_off", ["tickets"])
    db_session.commit()
    assert ask(admin_headers).status_code == 200
    assert len(sent) == 2 and all("tools" not in body for body in sent)


def test_admins_without_a_key_are_pointed_to_the_analyser(client, manager_headers):
    analyser = chatbot.no_answer() + " For ticket figures, open the Ticket Analyser."
    events = _events(client.post("/api/chatbot/ask/stream", headers=manager_headers, json={"question": "top 5 issues last week"}))
    assert [e for e, _ in events] == ["sources", "delta", "done"] and events[1][1]["text"] == analyser
    data = client.post("/api/chatbot/ask", headers=manager_headers, json={"question": "top 5 issues last week"}).json()["data"]
    assert data == {"answer": analyser, "sources": []}


def test_staff_s_model_reads_only_the_fix_with_ticket_numbers_blanked(client, manager_headers, staff_headers,
                                                                      engineer_headers, monkeypatch):
    _upload_tickets(client, manager_headers)
    sent = _fake_model(monkeypatch, "[CASE1] clear the cached credentials")
    client.post("/api/chatbot/ask", headers=staff_headers, json=TICKETS_QUESTION)
    system = sent[-1]["system"]
    assert "Cleared cached credentials in Credential Manager" in system and "Same fix as [ticket]." in system
    assert "INC0099999" not in system and "INC900" not in system
    assert "Outlook keeps asking" not in system and "Problem:" not in system
    # a viewer with Tickets access still gives the model the whole ticket
    client.post("/api/chatbot/ask", headers=engineer_headers, json=TICKETS_QUESTION)
    system = sent[-1]["system"]
    assert "[INC900]" in system and "Problem: Outlook keeps asking for password" in system and "INC0099999" in system


def test_insights_show_ticket_refs_only_with_tickets_access(client, manager_headers, db_session):
    from app.models import ChatQuestion

    import_kb(client, manager_headers)
    _settle()  # the background rebuild shares the test database's one connection
    db_session.add(ChatQuestion(question="printer locked", matched=True, cited="KB0000001,INC900"))
    db_session.commit()

    def top():
        data = client.get("/api/chatbot/insights", headers=manager_headers).json()["data"]
        return [s["ref"] for s in data["top_sources"]]

    assert sorted(top()) == ["INC900", "KB0000001"]
    _hide_tickets(db_session, "manager@example.com")
    assert top() == ["KB0000001"]


def test_staff_without_a_key_get_the_article_quoted_never_the_ticket(client, manager_headers, staff_headers):
    _upload_tickets(client, manager_headers)
    outlook = record("KB0000011", "Outlook password prompts",
                     "<p>If Outlook asks for your password again, sign out of Office and sign back in.</p>")
    import_kb(client, manager_headers, EXPORT.replace("</xml>", outlook + "</xml>"))
    _settle()  # the background rebuild indexes the article and the ticket together
    # the question matches both: a viewer with Tickets access is sent both
    full = _events(client.post("/api/chatbot/ask/stream", headers=manager_headers, json=TICKETS_QUESTION))
    assert {s["ref"] for s in full[0][1]["sources"]} >= {"KB0000011", "INC900"}

    data = client.post("/api/chatbot/ask", headers=staff_headers, json=TICKETS_QUESTION).json()["data"]
    assert data["answer"].startswith("AI answers are off") and "KB0000011" in data["answer"]
    assert [s["ref"] for s in data["sources"]] == ["KB0000011"]
    raw = client.post("/api/chatbot/ask/stream", headers=staff_headers, json=TICKETS_QUESTION).text
    for body in (json.dumps(data), raw):
        assert "INC" not in body and PROBLEM not in body and "Credential Manager" not in body
        assert '"case"' not in body and "CASE" not in body and chatbot.CASE_TITLE not in body
    assert "KB0000011" in raw and "sign out of Office" in raw


# ---------- a knowledge base the pack does not list ----------


DOOR = {"question": "My label printer is locked"}
DOOR_STEP = "Bring the locked printer"


@pytest.fixture()
def unlisted(monkeypatch):
    """The starter pack as it is: it lists no knowledge bases."""
    monkeypatch.setattr(starter, "KNOWLEDGE_BASES", {})


def _asked(client, headers, question=DOOR) -> list[str]:
    """Both ways of asking, whole."""
    texts = [client.post(f"/api/chatbot/{path}", headers=headers, json=question).text for path in ("ask", "ask/stream")]
    _settle()
    return texts


@pytest.mark.parametrize("keyed", [False, True])
def test_an_unlisted_article_is_only_for_staff_who_see_tickets(
    client, manager_headers, engineer_headers, staff_headers, monkeypatch, unlisted, keyed
):
    assert import_kb(client, manager_headers).status_code == 201
    _settle()
    sent = _fake_model(monkeypatch, "Here it is. [KB0000001]") if keyed else []
    for text in _asked(client, staff_headers):
        assert "KB0000001" not in text and DOOR_STEP not in text and "Label printer" not in text
    assert sent == []  # nor does the model read it for them
    for text in _asked(client, engineer_headers):
        assert "KB0000001" in text and (keyed or "(internal, for IT support staff)" in text)
    assert len(sent) == 2 * keyed and all("[KB0000001] (internal) Unlock" in body["system"] for body in sent)


def test_a_file_said_to_be_open_is_for_everyone(client, manager_headers, staff_headers, unlisted):
    import_kb(client, manager_headers, open_to_all="true")
    _settle()
    for text in _asked(client, staff_headers):
        assert "KB0000001" in text and DOOR_STEP in text and "(internal" not in text


def test_what_was_said_of_one_file_is_not_said_of_the_next(client, manager_headers, staff_headers, db_session, unlisted):
    from app.models import KbArticle

    import_kb(client, manager_headers, open_to_all="true")
    assert {a.staff_only for a in db_session.query(KbArticle)} == {False}
    _settle()
    db_session.expire_all()
    import_kb(client, manager_headers, content="<xml>" + record("KB0000009", "Label printer stock", "<p>Order label printers when few are left.</p>") + "</xml>")
    assert [(a.number, a.staff_only) for a in db_session.query(KbArticle)] == [("KB0000009", True)]


def test_a_corrected_import_is_withheld_before_the_index_is_rebuilt(
    client, manager_headers, engineer_headers, staff_headers, unlisted, monkeypatch
):
    import_kb(client, manager_headers, open_to_all="true")
    _settle()
    for text in _asked(client, staff_headers):
        assert DOOR_STEP in text
    monkeypatch.setattr(chatbot, "_refresh_soon", lambda db: None)  # the rebuild is still to come
    import_kb(client, manager_headers)
    for text in _asked(client, staff_headers):
        assert "KB0000001" not in text and DOOR_STEP not in text
    assert "KB0000001" in _asked(client, engineer_headers)[0]


def test_articles_withheld_do_not_crowd_out_open_ones(client, manager_headers, staff_headers, db_session, unlisted, monkeypatch):
    from app.models import KbArticle

    db_session.add_all([
        KbArticle(number="KB1", title="Label printer locked", body="Label printer locked: the steps for support staff.", staff_only=True),
        KbArticle(number="KB2", title="Labels", body=f"{'General advice about labels. ' * 20}A label printer that is locked goes to the IT desk."),
    ])
    db_session.commit()
    monkeypatch.setattr(chatbot, "TOP_PASSAGES", 1)
    for text in _asked(client, staff_headers):
        assert "KB2" in text and "KB1" not in text
    assert "KB1" in _asked(client, manager_headers)[0]


def test_insights_do_not_name_a_withheld_article(client, manager_headers, db_session, unlisted):
    from app.models import ChatQuestion

    import_kb(client, manager_headers)
    _settle()
    db_session.add(ChatQuestion(question="printer locked", matched=True, cited="KB0000001"))
    db_session.commit()
    _hide_tickets(db_session, "manager@example.com")
    assert client.get("/api/chatbot/insights", headers=manager_headers).json()["data"]["top_sources"] == []


def test_listed_knowledge_bases_decide_whatever_is_said_of_the_file(client, manager_headers, db_session):
    from app.models import KbArticle

    for said in ("true", "false"):
        import_kb(client, manager_headers, open_to_all=said)
        _settle()
        db_session.expire_all()
        assert {(a.knowledge_base, a.staff_only) for a in db_session.query(KbArticle)} == {
            ("Help articles", False), (starter.STAFF_KNOWLEDGE_BASE, False)}
