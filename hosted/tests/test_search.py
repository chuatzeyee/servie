"""Search in the database against the self-hosted server's index in memory, on the same rows."""

from __future__ import annotations

import random
import time

import pytest

from app import kb
from app.models import KbArticle, TicketBatch, TicketRow
from app.routes import chatbot
from app.ticket_presets import PRESETS, ticket_ref
from chat_help import OUTLOOK, add_article, add_ticket
from sqlalchemy import delete, insert, select, text, update
from tests.conftest import make_user

TEXTS = [
    "", "How do I set up the VPNs on 2 Macs?", "address addresses his bus gas class", "caf\u00e9 na\u00efve \u4f60\u597d x86_64 a1 b", "it's the user's PCs",
    "Mail alex.morgan+x@mail.example.com or +44 20 7946 0958 or (202) 555-0147, 9123 4567, 91234567.",
    "2026-07-06 at 09:15 on 10.0.0.1, INC0012345 and 2026 1234, 07700 900123, 1.5555-0147, 555-0147", "x" * 300,
]


def test_words_people_and_references_are_the_same(db_session):
    one = lambda sql, **values: db_session.execute(text(sql), values).scalar_one()
    for each in TEXTS:
        assert one("select array(select servie.search_words(:t))", t=each) == [w[:200] for w in kb.tokens(each)]
        assert one("select servie.without_people(:t, :n)", t=each, n=[]) == kb.scrub(each, [])
    said = "Alice Tan (alice) lost it; TAN's desk. Bob+Lim (x) reset it for O'Neil."
    names = ["Alice Tan", "Bob+Lim (x)", "O'Neil", "", "Al"]
    assert one("select servie.without_people(:t, :n)", t=said, n=names) == kb.scrub(said, names)
    for system in [*PRESETS, "something new"]:
        assert one("select servie.ticket_ref(:s, '12')", s=system) == ticket_ref(system, "12")
    for body in ("", "\n\na", "a" * 1600 + "\nb", "\n".join(["word " * 60] * 20), "x\n" * 900):
        parts = db_session.execute(text("select body from servie.article_parts(:b)"), {"b": body}).scalars().all()
        assert parts == [p.text for p in kb.chunks(kb.Article("1", "t", "k", body, False, None, None))]


THINGS = ("printer outlook vpn laptop monitor password account wifi teams onedrive excel browser scanner phone badge projector keyboard mouse "
          "docking storage certificate license mailbox calendar").split()
VERBS = "reset restart connect install update remove share print sync lock unlock replace renew forward approve map encrypt restore".split()
PLACES = "office home meeting room lobby desk warehouse lab branch reception".split()
FILLER = ("open settings then choose the option and wait until it finishes sign in again check cable network button window menu screen "
          "support team message error code driver version policy security update").split()


def generated(db, rng, articles=150, tickets=600):
    """A knowledge base whose words are as uneven as real ones: each article is about two things."""
    who = make_user(db, "up@example.com")
    batch = TicketBatch(filename="x", dataset="incident", system="servicenow", row_count=tickets, uploaded_by_id=who.id)
    db.add(batch)
    db.flush()

    def words(things, n):
        return " ".join(rng.choice(things if rng.random() < 0.2 else FILLER) for _ in range(n))

    def about():
        return [rng.choice(THINGS), rng.choice(VERBS), rng.choice(THINGS), rng.choice(PLACES)]

    def article(n):
        a = about()
        return {"number": f"KB{n:07d}", "title": f"How to {a[1]} the {a[0]} {rng.choice(['', 'at ' + a[3], 'and ' + a[2]])}".strip(), "knowledge_base": "K",
                "body": "\n".join(words(a, rng.randint(8, 60)) for _ in range(rng.randint(2, 25))), "staff_only": rng.random() < 0.3}

    def ticket(n):
        a = about()
        return {"batch_id": batch.id, "number": f"INC{rng.randint(1, tickets):07d}", "description": f"{a[0]} does not {a[1]} in the {a[3]}",
                "resolution_notes": words(a, rng.randint(5, 50)) if rng.random() < 0.8 else ""}

    db.execute(insert(KbArticle), [article(n) for n in range(articles)])
    db.execute(insert(TicketRow), [ticket(n) for n in range(tickets)])
    db.commit()


def questions(rng, n):
    forms = ("How do I {v} my {t}?", "My {t} will not {v} at {p}", "{t}", "{v} {t} {u}", "cannot {v} the {t} after the {u} update in the {p}", "what is the lunch menu in the {p}")
    return [rng.choice(forms).format(t=rng.choice(THINGS), u=rng.choice(THINGS), v=rng.choice(VERBS), p=rng.choice(PLACES)) for _ in range(n)]


@pytest.mark.parametrize("full, tickets", [(True, True), (False, True), (True, False)])
def test_the_first_sources_are_the_python_index_s(organisation, db_session, full, tickets):
    organisation.seed()
    rng = random.Random(f"{full}{tickets}")
    generated(db_session, rng)
    _, index, _ = chatbot._build(db_session)
    first = six = 0
    asked = questions(rng, 300)
    for question in asked:
        hidden = lambda p: (p.kind == "ticket" and not tickets) or (p.kind == "kb" and not full and p.staff_only)
        theirs = [(p.kind, p.ref, p.text) for p in index.search(question, 6, hidden)]
        rows = db_session.execute(text(
            "select s.kind, s.ref, case s.kind when 'kb' then p.body else (servie.ticket_passage(r)).body end from servie.search(:q, 6, :full, :tickets) s "
            "join servie.search_passages p using (kind, ref, part) left join servie.ticket_rows r on r.id = p.row_id order by s.score desc, s.kind desc, s.ref desc, s.part desc"),
            {"q": question, "full": full, "tickets": tickets}).all()
        ours = [tuple(row) for row in rows]
        first += ours[:3] == theirs[:3]
        six += {o[:2] for o in ours} == {t[:2] for t in theirs}
    print(f"\nthe first three agree on {first} of {len(asked)}, all six on {six}")
    assert first >= 0.98 * len(asked) and six >= 0.98 * len(asked)


def refs(db, question):
    return db.execute(text("select ref from servie.search(:q, 6, true, true)"), {"q": question}).scalars().all()


def test_the_words_follow_every_change_of_tickets_and_articles(db_session):
    first = add_ticket(db_session, notes="Cleared the credential cache")
    assert refs(db_session, "credential cache") == ["INC900"]
    newer = add_ticket(db_session, notes="Replaced the token", caller="UIN-0000000001")
    assert refs(db_session, "credential cache") == [] and refs(db_session, "token") == ["INC900"]
    db_session.execute(update(TicketRow).where(TicketRow.id == newer.id).values(topic="Other"))  # a label is no text
    assert refs(db_session, "token") == ["INC900"]
    db_session.execute(update(TicketRow).where(TicketRow.id == newer.id).values(resolution_notes="Changed the certificate"))
    assert refs(db_session, "token") == [] and refs(db_session, "certificate") == ["INC900"]
    db_session.execute(delete(TicketBatch).where(TicketBatch.id == newer.batch_id))  # the earlier upload still has it
    assert refs(db_session, "certificate") == [] and refs(db_session, "credential cache") == ["INC900"]
    db_session.execute(delete(TicketRow).where(TicketRow.id == first.id))
    assert refs(db_session, "credential cache") == []
    add_ticket(db_session, number="7", system="zendesk", notes="Swapped the toner", description="Printer")
    add_ticket(db_session, number="7", system="jira-service-management", notes="Swapped the toner", description="Printer")
    assert sorted(refs(db_session, "toner")) == ["Jira Service Management 7", "Zendesk 7"]
    add_article(db_session, "KB1", "Badges", "Ask the lobby for a badge")
    assert refs(db_session, "lobby") == ["KB1"]
    db_session.execute(update(KbArticle).values(body="Ask reception for a badge"))
    assert refs(db_session, "lobby") == [] and refs(db_session, "reception") == ["KB1"]
    db_session.execute(delete(KbArticle))
    assert refs(db_session, "reception") == []


def test_a_ticket_s_people_are_not_in_the_answer(client, engineer_headers, db_session):
    add_ticket(db_session, description="Outlook keeps asking Alice for password",
               notes="Alice Tan confirmed on +44 20 7946 0958 that Bob cleared it in Credential Manager")
    # no way in stores a name; were there one all the same, it would still be taken out here
    db_session.execute(text("update ticket_rows set caller = 'Alice Tan', assigned_to = 'Bob Lim'"))
    db_session.commit()
    data = client.post("/api/chatbot/ask", headers=engineer_headers, json=OUTLOOK).json()["data"]
    assert data["sources"][0]["title"] == "Outlook keeps asking [name] for password" and "[name] confirmed on [phone]" in data["answer"]
    assert not any(leaked in str(data) for leaked in ("Alice", "Tan ", "Bob", "7946"))


@pytest.mark.parametrize("articles, tickets", [(400, 20000)])
def test_a_large_organisation_is_answered_in_time(client, engineer_headers, db_session, articles, tickets):
    generated(db_session, random.Random(1), articles, 1000)
    # what an upload of the rest adds, in one statement
    copy = ("insert into ticket_rows (batch_id, number, description, resolution_notes) select batch_id, 'X' || g || number, description, resolution_notes "
            "from ticket_rows cross join generate_series(1, :n) g where number like 'INC%'")
    began = time.monotonic()
    db_session.execute(text(copy), {"n": tickets // 1000 - 1})
    stored = time.monotonic() - began
    db_session.commit()
    began = time.monotonic()
    for question in questions(random.Random(2), 10):
        assert client.post("/api/chatbot/ask", headers=engineer_headers, json={"question": question}).status_code == 200
    each = (time.monotonic() - began) / 10
    size = db_session.execute(select(text("sum(pg_column_size(p.*)) from servie.search_passages p"))).scalar_one()
    print(f"\n{articles} articles, {tickets} tickets: stored in {stored:.1f} s, a question takes {1000 * each:.0f} ms, the words take {size / 1e6:.1f} MB")
    assert each < 1.5


def test_an_organisation_with_overlapping_uploads_can_be_deleted_from_inside(organisation, db_session):
    """As the function does it: the owner's rights, with the organisation set (servie.delete_this_organisation)."""
    from harness.stack import owner

    for notes in ("First upload", "Second upload", "Third upload"):
        for number in ("INC1", "INC2"):
            add_ticket(db_session, number, notes=notes)
    add_article(db_session)
    with owner().transaction():
        owner().execute("select set_config('servie.org_id', %s, true)", (organisation.id,))
        owner().execute("select servie.delete_organisation(%s)", (organisation.id,))
    assert owner().execute("select count(*) from servie.search_passages where org_id = %s", (organisation.id,)).fetchone() == (0,)
