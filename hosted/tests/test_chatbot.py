"""IT help without the AI service: the import in parts, insights as the self-hosted server counts them, and
that no organisation reaches another's."""

from __future__ import annotations

import json
import threading
import uuid
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone

import pytest

from app.models import ChatQuestion, KbArticle, Role, User
from chat_help import OUTLOOK, PRINTER, add_article, add_ticket, events, signed_in, without_tickets
from harness.client import FunctionClient
from harness.stack import Organisation, api_address, owner
from tests.conftest import make_user

KB = "/api/chatbot/kb"


def article(number="KB0000001", title="Unlock the Label printer", body="Bring the locked printer to the IT desk.", **more):
    return {"number": number, "title": title, "body": body, "has_images": False, "updated_at": "2026-05-10T03:22:11Z", "valid_to": None, **more}


def send(client, headers, *articles, number=None, part=1, of=1, dropped=None, name="knowledge.json", **form):
    body = {"import": number or str(uuid.uuid4()), "part": part, "of": of, "articles": list(articles), "dropped": dropped or {}}
    return client.post(KB, headers=headers, files={"file": (name, json.dumps(body).encode(), "application/json")}, data=form)


def numbers(db):
    db.expire_all()
    return sorted(n for (n,) in db.query(KbArticle.number))


def test_an_import_in_parts_replaces_the_articles_at_its_end(client, manager_headers, engineer_headers, db_session):
    add_article(db_session, "KB0000009", "Old", "Label printer that is locked: the old way.")
    number = str(uuid.uuid4())
    first = send(client, manager_headers, article(), article("KB2", "Twice", "first"), number=number, of=2, dropped={"expired": 2})
    assert (first.status_code, first.json()["data"]) == (201, {"received": 1, "of": 2}) and numbers(db_session) == ["KB0000009"]
    # the same part again, as after a lost answer
    send(client, manager_headers, article(), article("KB2", "Twice", "first"), number=number, of=2, dropped={"expired": 2})
    last = send(client, manager_headers, article("KB2", "Twice", "second"), number=number, part=2, of=2).json()["data"]
    assert last["kept"] == 3 and last["dropped"] == {"expired": 2} and numbers(db_session) == ["KB0000001", "KB2"]
    assert db_session.get(KbArticle, "KB2").body == "second" and db_session.get(KbArticle, "KB2").staff_only is True
    status = client.get("/api/chatbot/status", headers=engineer_headers).json()["data"]
    assert (status["articles"], status["knowledge_bases"], status["imported_at"]) == (2, {"Knowledge base": 2}, last["imported_at"])
    assert status["import_asks_readers"] is True and status["can_import"] is False and status["ticket_form"] is None
    send(client, manager_headers, article(), open_to_all="true")
    db_session.expire_all()
    assert [(a.number, a.staff_only) for a in db_session.query(KbArticle)] == [("KB0000001", False)]


def test_what_is_no_part_of_an_import_is_refused(client, manager_headers, engineer_headers, db_session):
    add_article(db_session)
    assert send(client, engineer_headers, article("KB2")).status_code == 403
    assert send(client, manager_headers, article("KB2"), name="kb.json.exe").status_code == 400
    assert send(client, manager_headers).status_code == 400  # nothing usable
    for wrong in ({"part": 3, "of": 2}, {"of": 21}, {"number": "x"}, {"dropped": {"x": -1}}):
        assert send(client, manager_headers, article("KB2"), **wrong).status_code == 422
    for wrong in (article(number="x" * 41), article(updated_at="yesterday"), article(valid_to="2026-13-01"), article(staff_only=False), {}, 7):
        assert send(client, manager_headers, wrong).status_code == 422
    assert client.post(KB, headers=manager_headers, files={"file": ("k.json", b"{", "application/json")}).status_code == 400
    assert numbers(db_session) == ["KB0000001"]


def test_the_last_parts_at_the_same_moment_and_two_imports_at_once(client, organisation, manager_headers, db_session):
    def together(jobs):
        def one(job):
            with FunctionClient(organisation) as mine:
                answers.append(send(mine, manager_headers, article(job.pop("article")), **job).json()["data"])
        answers = []
        threads = [threading.Thread(target=one, args=(job,)) for job in jobs]
        [t.start() for t in threads]
        [t.join() for t in threads]
        return answers

    for _ in range(3):
        number = str(uuid.uuid4())
        answers = together([{"article": f"KB{n}", "number": number, "part": n, "of": 4} for n in range(1, 5)])
        assert sum("kept" in a for a in answers) == 1 and numbers(db_session) == ["KB1", "KB2", "KB3", "KB4"]
    answers = together([{"article": f"X{n}"} for n in range(4)])
    assert all(a["kept"] == 1 for a in answers) and len(numbers(db_session)) == 1


def test_the_largest_part_is_taken_in_time(client, manager_headers, engineer_headers, db_session):
    import time

    big = [article(f"KB{n:07d}", f"How to set up device {n}", "\n".join(["Open settings and choose the option for the network cable. " * 5] * 5)) for n in range(2000)]
    number, began, took = str(uuid.uuid4()), time.monotonic(), []
    for part in range(1, 3):
        at = time.monotonic()
        answer = send(client, manager_headers, *big[(part - 1) * 1000:part * 1000], number=number, part=part, of=2)
        took.append(time.monotonic() - at)
        assert answer.status_code == 201, answer.text
    print(f"\n2,000 articles, {len(json.dumps(big)) / 1e6:.1f} MB: parts took {[round(t, 1) for t in took]} s, together {time.monotonic() - began:.1f} s")
    assert answer.json()["data"]["kept"] == 2000


def test_insights_as_the_self_hosted_server_counts_them(client, manager_headers, db_session, same_answer):
    manager = db_session.query(User).filter_by(email="manager@example.com").one()
    add_article(db_session)
    add_article(db_session, "KB2", "For staff", "x", staff_only=True)
    now = datetime.now(timezone.utc)
    rated = [(1, True, "KB0000001,INC1"), (-1, True, "KB2,KB0000001"), (0, False, ""), (0, True, "INC1"), (-1, False, "KB2"), (1, True, "KB9"), (0, True, "INC2")]
    db_session.add_all(ChatQuestion(question=f"q{n}", rating=r, matched=m, cited=c, created_at=now - timedelta(days=n * 9, hours=1)) for n, (r, m, c) in enumerate(rated))
    db_session.commit()
    for days in ("", "?days=20", "?days=0", "?days=9999"):
        same_answer(manager, f"/api/chatbot/insights{days}")
    assert client.get("/api/chatbot/insights", headers=manager_headers).json()["data"]["questions"] == 4


def test_the_same_answers_as_the_self_hosted_server(client, db_session, same_answer, engineer_headers):
    engineer = db_session.query(User).filter_by(email="eng@example.com").one()
    from app.routes import chatbot

    staff = make_user(db_session, "sam@example.com")
    without_tickets(db_session)
    add_article(db_session, body="\n".join(f"Step {n} for the locked label printer: turn it off and on, then wait. {'More text. ' * 40}" for n in range(12)))
    add_article(db_session, "KB2", "Password for Outlook", "Reset it for the user.", staff_only=True, has_images=True)
    add_ticket(db_session)
    chatbot._state.update(key=None, index=None, tickets=0, busy=False)
    try:
        for person in (engineer, staff):
            for body in (PRINTER, OUTLOOK, {"question": "lunch"}, {"question": "and the other?", "history": [{"role": "user", "content": PRINTER["question"]}]}):
                same_answer(person, "/api/chatbot/ask", "POST", json=body)
    finally:
        chatbot._state.update(key=None, index=None, tickets=0, busy=False)


# ---------- another organisation ----------


@contextmanager
def another():
    """A second organisation with an article, a ticket, a question and a request of its own."""
    from app.db import make_engine
    from sqlalchemy.orm import sessionmaker

    theirs = Organisation()
    theirs.seed()
    database = make_engine(api_address(theirs.id), pool_size=1)
    with sessionmaker(bind=database, expire_on_commit=False)() as db, FunctionClient(theirs) as client:
        yield db, client
    database.dispose()


def test_no_organisation_reaches_another_s(client, organisation, manager_headers, engineer_headers, db_session):
    with another() as (their_db, their_client):
        add_article(their_db, title="Secret label printer", body="The locked label printer opens with the secret word.")
        add_ticket(their_db)
        other = make_user(their_db, "eng@example.com")  # the same Google account may be in both
        number = events(their_client.post("/api/chatbot/ask/stream", json=PRINTER, headers=signed_in(other)))[0][1]["id"]
        for question in (PRINTER, OUTLOOK):
            for path in ("/api/chatbot/ask", "/api/chatbot/ask/stream"):
                text = client.post(path, json=question, headers=engineer_headers).text
                assert "ecret" not in text and "INC900" not in text and "I could not find this" in text
        assert client.post("/api/chatbot/feedback", json={"id": number, "rating": 1}, headers=engineer_headers).status_code == 404
        assert client.get("/api/chatbot/insights", headers=manager_headers).json()["data"]["gaps"] != [] and "Secret" not in client.get(
            "/api/chatbot/insights", headers=manager_headers).text
        status = client.get("/api/chatbot/status", headers=engineer_headers).json()["data"]
        assert (status["articles"], status["tickets"]) == (0, 0)
        # an import here, also one that names the other's import, leaves theirs alone
        waiting = str(uuid.uuid4())
        their_manager = signed_in(make_user(their_db, "boss@example.com", role=Role.manager))
        send(their_client, their_manager, article("KB5", "Theirs"), number=waiting, of=2)
        assert send(client, manager_headers, article("KB6", "Ours"), number=waiting, part=2, of=2).json()["data"] == {"received": 1, "of": 2}
        send(client, manager_headers, article("KB7"))
        assert numbers(their_db) == ["KB0000001"] and numbers(db_session) == ["KB7"]
        # and their token opens nothing here
        stranger = signed_in(make_user(their_db, "outsider@example.com"))
        for method, path, sent in (("GET", "status", {}), ("GET", "insights", {}), ("POST", "ask", {"json": PRINTER}), ("POST", "ask/stream", {"json": PRINTER}),
                                   ("POST", "feedback", {"json": {"id": 1, "rating": 1}})):
            assert client.request(method, f"/api/chatbot/{path}", headers=stranger, **sent).status_code == 403
        assert send(client, stranger, article()).status_code == 403


@pytest.mark.parametrize("path", ["/api/ai"])
def test_one_organisation_s_yes_is_not_another_s(client, admin_headers, path):
    from ai_help import NOTICE

    with another() as (their_db, their_client):
        boss = signed_in(make_user(their_db, "head@example.com", role=Role.admin))
        assert client.put(path, json={"on": True, "notice": NOTICE}, headers=admin_headers).json()["data"]["on"] is True
        assert their_client.get(path, headers=boss).json()["data"]["on"] is False
    assert owner().execute("select count(*) from servie.app_settings where key = 'ai' and org_id = %s", (client.organisation.id,)).fetchone() == (1,)
