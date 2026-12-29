"""No person's name is kept in ticket data: at upload, and whatever writes a ticket."""

import json
import time

import pytest
from sqlalchemy import inspect, text

from app import pack, starter
from app.models import SurveyResult, TicketPerson, TicketRow
from app.routes import tickets as routes
from app.ticket_people import NAME, REMOVED, UIN, TextCleaner, person_id, without_marks
from app.tickets import Rule, _compile, classify
from tests.ticket_fixtures import _make_xlsx, upload

CALLER, HELPER, THIRD = "Zephyrine Quillfeather", "Barnabas Oakenshaw (Ext)", "Tarquin Mossgrove Vane"


def test_a_person_is_one_stable_number_however_the_name_is_typed():
    uin = person_id(CALLER)
    assert UIN.fullmatch(uin)
    assert person_id("  zephyrine   QUILLFEATHER ") == uin == person_id(f"{CALLER} (C)") == person_id(uin)
    assert person_id(THIRD) != uin
    assert person_id("") == person_id(None) == ""


def test_the_number_depends_on_the_servers_secret(monkeypatch):
    from app import ticket_people

    before = person_id(CALLER)
    monkeypatch.setattr(ticket_people, "get_settings", lambda: type("S", (), {"secret_key": "x" * 40})())
    assert person_id(CALLER) != before


@pytest.mark.parametrize("raw, clean", [
    (f"Call {THIRD} about the laptop", "Call [name] about the laptop"),
    ("Handed to Mossgrove Tarquin today", "Handed to [name] today"),
    (f"{THIRD}'s laptop and Quillfeather's PC", "[name]'s laptop and [name]'s PC"),
    ("quillfeather called again", "[name] called again"),
    ("Dear Rupertine, printer is down", "Dear [name], printer is down"),
    ("Printer is down.\nThanks,\nRupertine Hale", "Printer is down.\nThanks,\n[name]"),
    ("Name: Rupertine Hale", "Name: [name]"),
    ("On behalf of Rupertine Hale", "On behalf of [name]"),
    ("Mail r.hale@example.com or 91234567", "Mail [removed] or [removed]"),
    ("Mail tarquin.mossgrove.vane@example.com", "Mail [removed]"),
    ("C:" + r"\Users\rhale is full", "C:" + r"\Users\[removed] is full"),
    (r"ACME-HQ\rhale is locked", r"ACME-HQ\[removed] is locked"),
])
def test_people_leave_the_text(raw, clean):
    assert TextCleaner([CALLER, HELPER, THIRD]).clean(raw, [CALLER, HELPER]) == clean


@pytest.mark.parametrize("text_", [
    "How do I apply for a new token?", "Hi Team, unable to install MATLAB, error 1603",
    "May I know if Microsoft Teams can work on Surface Pro", "",
    "Mail/VPN account locked, see the VPN/Mail guide", "My token is locked after PIN retries. Thanks", "HP LaserJet at Level 5 jammed",
    r"D:\DATA\report.xlsx will not open", "\\" * 2 + r"SERVER\share is full", r"HKLM\Software is locked",
])
def test_ordinary_ticket_text_is_untouched(text_):
    assert TextCleaner([CALLER, "May Tan"]).clean(text_, ["May Tan"]) == text_


@pytest.mark.parametrize("piece", ["printer jam ", "Quillfeather ", "Dear ", " ", "a", "A-", "Name: A ", "Thanks \n", "9 ", "a.b"])
def test_a_huge_ticket_text_is_cleaned_quickly(piece):
    cleaner = TextCleaner([CALLER, HELPER], known={person_id(THIRD)})
    start = time.process_time()
    cleaner.clean((piece * 200_000)[:200_000], [CALLER])
    assert time.process_time() - start < 10  # was minutes when each word re-read the text before it


def test_a_full_name_seen_before_is_found_without_a_list_of_names():
    cleaner = TextCleaner([], known={person_id(THIRD)})
    assert cleaner.clean(f"Ask {THIRD.lower()} first") == "Ask [name] first"


def _everything(engine) -> str:
    with engine.connect() as c:
        tables = inspect(c).get_table_names()
        return "\n".join(str(r) for t in tables for r in c.execute(text(f'SELECT * FROM "{t}"'))).casefold()


def test_an_upload_stores_no_name_anywhere(client, admin_headers, db_session, engine):
    def row(number, caller, description, helper):
        return [number, "01/06/2026 09:00:00", caller, "HR", "IT Systems", "", "", description, "Open", "Service Desk", helper]

    first = _make_xlsx([row("INC1", CALLER, f"{THIRD} cannot print. Regards, {CALLER}", HELPER),
                        row("INC2", THIRD, "Printer jam", HELPER)])
    assert upload(client, admin_headers, content=first).status_code == 201
    later = _make_xlsx([row("INC3", CALLER, f"Same as {THIRD}", "")])  # not on this file's tickets
    assert upload(client, admin_headers, content=later).status_code == 201

    stored = _everything(engine)
    for word in ("quillfeather", "zephyrine", "oakenshaw", "barnabas", "mossgrove", "tarquin"):
        assert word not in stored
    rows = {r.number: r for r in db_session.query(TicketRow)}
    assert rows["INC1"].caller == rows["INC3"].caller == person_id(CALLER)  # still one person
    assert rows["INC1"].assigned_to == rows["INC2"].assigned_to == person_id(HELPER)
    assert db_session.query(TicketPerson).count() == 3
    assert client.get(f"/api/tickets/rows?q={person_id(CALLER)}", headers=admin_headers).json()["meta"]["total"] == 2


def test_nothing_can_store_a_name_on_a_ticket():
    row = TicketRow(caller=CALLER)
    row.assigned_to = HELPER
    assert (row.caller, row.assigned_to) == (person_id(CALLER), person_id(HELPER))


GONE = ("quillfeather", "zephyrine", "oakenshaw", "barnabas", "mossgrove", "tarquin", "z.q@example.com")


@pytest.mark.parametrize("filename", ["export.csv", "export.xlsx"])
def test_no_name_is_kept_from_any_systems_file(client, admin_headers, db_session, engine, monkeypatch, filename):
    """The person named in the first ticket's text is only met as a caller some chunks later."""
    monkeypatch.setattr(routes, "CHUNK", 2)
    rows = [["ID", "Subject", "Requester", "Assignee", "Notes"], ["1", f"{THIRD} cannot print", CALLER, HELPER, f"Told {CALLER}"]]
    rows += [[str(n), "Printer jam", "z.q@example.com", HELPER, ""] for n in range(2, 7)] + [["7", "Printer jam", THIRD, "", "Fixed"]]
    if filename.endswith("csv"):
        content = "\n".join(",".join(r) for r in rows).encode()
    else:
        content = _xlsx(rows)
    mapping = {"number": "ID", "description": "Subject", "caller": "Requester", "assigned_to": "Assignee", "resolution_notes": "Notes"}
    resp = client.post("/api/tickets/upload", headers=admin_headers, files={"file": (filename, content)},
                       data={"system": "zendesk", "mapping": json.dumps(mapping)})
    assert resp.status_code == 201, resp.text
    stored = _everything(engine)
    assert [word for word in GONE if word in stored] == []
    first = db_session.query(TicketRow).filter_by(number="1").one()
    assert (first.description, first.resolution_notes) == ("[name] cannot print", "Told [name]")
    assert db_session.query(TicketPerson).count() == 4


def _xlsx(rows) -> bytes:
    import io

    import openpyxl

    book = openpyxl.Workbook()
    for row in rows:
        book.active.append(row)
    out = io.BytesIO()
    book.save(out)
    return out.getvalue()


def test_no_name_is_kept_from_a_survey(client, admin_headers, db_session, engine):
    db_session.add(TicketPerson(uin=person_id(HELPER)))  # met in a ticket before
    db_session.commit()
    content = _xlsx([["Assessment instance", "Trigger id", "Metric", "Actual value", "Taken on", "Metric type"],
                     ["AINST1", CALLER, "Was Barnabas Oakenshaw polite?", 4, "03/04/2026 09:00:00", "Mail z.q@example.com"],
                     ["AINST2", "Incident: INC0012399", "How was it?", 4, "03/04/2026 09:00:00", "IT service"]])
    assert upload(client, admin_headers, content=content).json()["data"]["receipt"]["rows"] == 2
    stored = _everything(engine)
    assert [word for word in GONE if word in stored] == []
    assert [(r.ticket, r.question, r.survey) for r in db_session.query(SurveyResult).order_by(SurveyResult.instance)] == [
        ("", "Was [name] polite?", "Mail [removed]"), ("INC0012399", "How was it?", "IT service")]


def test_the_sample_tickets_show_numbers(client, admin_headers, db_session):
    assert client.post("/api/setup/sample", headers=admin_headers).status_code == 201
    rows = db_session.query(TicketRow).all()
    assert rows and all(UIN.fullmatch(r.caller) and UIN.fullmatch(r.assigned_to) for r in rows)


def test_the_words_put_in_place_of_people_match_no_rule():
    greedy = _compile([Rule("topic", "name|removed", "Naming", 1), Rule("topic", r"[a-z]+", "Any letters", 2)])
    for word in (NAME, REMOVED):
        assert not any(c.isalnum() for c in without_marks(word)) and len(without_marks(word)) == len(word)
        assert classify(f"{word} 123", "", "", "", greedy).topic == "General Issue"
    assert classify("The name is wrong", "", "", "", greedy).topic == "Naming"


def test_every_kind_of_personal_data_becomes_the_one_word(monkeypatch):
    monkeypatch.setattr(pack, "private", None)
    monkeypatch.setattr(starter, "PERSONAL_DATA", ((r"BADGE\d+", "[badge printer]"),))
    assert TextCleaner([]).clean("BADGE77 lost") == "[removed] lost"
