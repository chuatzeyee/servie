"""An upload with a file and nothing else, as the ServiceNow sync and bookmark send it, stores exactly
what it stored before imports from other systems existed, but for the names of people, which became
numbers since. The values were recorded from that code."""
import hashlib
import io
import json
from datetime import datetime

import openpyxl
import pytest
from sqlalchemy import inspect, select

from app.models import SurveyResult, TicketBatch, TicketRow
from app.ticket_people import person_id
from app.ticket_store import compiled_rules
from app.tickets import classify
from tests.ticket_fixtures import upload

LABELS = {"kind", "topic", "application", "team"}  # the rules' own, checked against them below
INCIDENT = ["Number", "Opened", "Caller", "Department String", "Incident Type", "Category", "Subcategory",
            "Short description", "Description", "State", "Assignment group", "Assigned to", "Location", "Priority",
            "Resolved", "Closed", "Close notes", "Close code", "Watch list"]


def _xlsx(*sheets):
    wb = openpyxl.Workbook()
    wb.remove(wb.active)
    for rows in sheets:
        ws = wb.create_sheet()
        for row in rows:
            ws.append(row)
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


INCIDENTS = _xlsx(
    [INCIDENT,
     ["INC001", "03/04/2026 09:00:00", " Ann Lee ", "Finance", "IT", "Software", "Licensed", "short", "VPN will not connect",
      "Closed", "Service Desk", "Bo Tan", "Main office", "3 - Moderate", "04/04/2026 10:30", "2026-04-05 11:00:00",
      "Reset the client", "Solved", "x"],
     ["INC002", "12/25/2026 09:00:00", None, "", "", "", "", "short", "x" * 300, "Open", "", "", "L" * 100, "", "", None, "", "", ""],
     [None] * len(INCIDENT),
     ["", "2026-12-25", "No number", "", "", "", "", "", "kept", "Open", "", "", "", "", "", "", "", "", ""],
     [40123, datetime(2026, 12, 3, 8, 15), 7, "", "", "", "", "", 12.5, True, "", "", "", "", "", "", "", "", ""]],
    [["Notes"], ["not tickets"]],
    [["number", "short description", "opened"], ["INC003", "=1+1", "25/12/2026 23:59"]],
)
WALKUPS = _xlsx([
    ["Number", "Opened", "Short description", "Opened for", "State", "Type", "Location"],
    ["IMS001", "22/09/2026 09:00:00", "Printer jammed", "Ann Lee", "Closed Complete", "Walk-up", "Counter 1"],
])


def _stored(db):
    names = [c.key for c in inspect(TicketRow).columns if c.key not in LABELS]
    people = {person_id(name): name for name in ("Ann Lee", "Bo Tan", "No number", "7")}
    return [{n: people.get(str(getattr(r, n)), str(getattr(r, n))) for n in names}
            for r in db.scalars(select(TicketRow).order_by(TicketRow.id))]


def _digest(rows):
    return hashlib.sha256(json.dumps(rows, sort_keys=True).encode()).hexdigest()


def test_an_upload_without_a_match_stores_what_it_always_stored(client, db_session, manager_headers):
    first = upload(client, manager_headers, "a.xlsx", INCIDENTS)
    second = upload(client, manager_headers, "b.xlsx", WALKUPS)
    # a slimmer export blanks nothing
    third = upload(client, manager_headers, "c.xlsx", _xlsx([["Number", "Description"], ["INC001", "VPN again"]]))
    assert [r.status_code for r in (first, second, third)] == [201, 201, 201]
    rows = _stored(db_session)
    assert [(r["number"], r["opened"], r["caller"]) for r in rows] == [
        ("INC001", "2026-04-03 09:00:00", "Ann Lee"),
        ("INC002", "None", ""),
        ("", "None", "No number"),
        ("40123", "2026-12-03 08:15:00", "7"),
        ("INC003", "2026-12-25 23:59:00", ""),
        ("IMS001", "2026-09-22 09:00:00", "Ann Lee"),
        ("INC001", "2026-04-03 09:00:00", "Ann Lee"),
    ]
    assert _digest(rows) == "43efce628e9eafd423f62c9e69324a9d1d16232b441d5c8094eeb63866f012c5"
    rules = compiled_rules(db_session)
    for row in db_session.scalars(select(TicketRow)):
        c = classify(row.description, row.incident_type, row.category, row.subcategory, rules)
        assert (row.kind, row.topic, row.application) == (c.kind, c.topic, c.application)
    assert [(b.filename, b.dataset, b.row_count) for b in db_session.scalars(select(TicketBatch))] == [
        ("a.xlsx", "incident", 5), ("b.xlsx", "interaction", 1), ("c.xlsx", "incident", 1)]
    receipt = first.json()["data"]["receipt"]
    receipt.pop("unclassified")
    assert receipt == {
        "dataset": "incident", "rows": 5, "new": 5, "updated": 0, "first_opened": "2026-04-03", "last_opened": "2026-12-25",
        "ignored_columns": ["Short description", "Watch list"], "unparsed_dates": 2, "has_resolution": True,
        "has_priority": True, "has_notes": True, "month": None}


def test_a_survey_export_is_still_read_as_one(client, db_session, manager_headers):
    sheet = _xlsx([["Assessment instance", "Document ID", "Metric", "Actual value", "Taken on"],
                   ["AINST001", "Incident: INC001", "How was it?", 4, "03/04/2026 09:00:00"]])
    resp = upload(client, manager_headers, "servicenow-survey-month-2026-04.xlsx", sheet)
    assert resp.status_code == 201, resp.text
    assert resp.json()["data"]["receipt"]["dataset"] == "survey"
    assert db_session.scalar(select(SurveyResult.taken_at)) == datetime(2026, 4, 3, 9)
    assert db_session.scalars(select(TicketRow)).all() == []


@pytest.mark.parametrize("name, body, why", [
    ("a.csv", b"Number,Description\nINC001,VPN\n", "Choose an .xlsx export"),
    ("a.xlsx", b"MZ\x00", "Could not read this file as xlsx"),
    ("a.xlsx", _xlsx([["Ticket ID", "Subject"], ["1", "VPN"]]),
     "This file needs the column Number, and Description or Short description. Export it again with both"),
])
def test_what_was_refused_still_is(client, manager_headers, name, body, why):
    resp = upload(client, manager_headers, name, body)
    assert (resp.status_code, why in resp.text) == (400, True), resp.text
