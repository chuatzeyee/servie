"""A file that arrives in parts gives the tickets, the names taken out and the receipt that it gives on the
self-hosted server."""

from __future__ import annotations

import csv
import io
import json
import random
from datetime import datetime

import openpyxl
import pytest

from app.models import TicketRow
from app.ticket_people import person_id
from harness.stack import owner
from twins import INSPECT, twins

PEOPLE = ["Zephyrine Quillfeather", "Barnabas Oakenshaw", "Tarquin Mossgrove", "Ann Tan", "Lee Wei Ming (Contractor)", "O'Brien, Se\u00e1n", "Stra\u00dfer Udo", "May Lim",
          "\u0130pek Y\u0131lmaz", "\u674e \u5c0f\u9f99", "UIN-0000000042", "X", "Jos\u00e9-Mar\u00eda P\u00e9rez", "BO TAN", "o'neil-smith dave"]
BITS = ["the printer on level 3 is down", "please reset my password", "call 9123 4567", "+65 6123 4567 now", "mail a.b@example.co.uk", "C:\\Users\\zquill\\x", "CORP\\bo.tan logged in",
        "Dear Helpdesk,", "Dear Mr Tan,", "Hi Zara", "Regards,\nBo", "Thanks. May", "Name: Bo Tan", "on behalf of Ann", "caller = Udo", "may I ask", "May came", "Will will", "install Foo Reader",
        "\u2019", "\n", "INC0012345", "2026", "12/03/2026", "555-0147", "[name] was here", "VPN", "caf\u00e9", "reported by Ming", "Ann's laptop", "HKLM\\Software", "Mdm Lim"]
SERVICENOW = ["Number", "Opened", "Caller", "Department String", "Incident Type", "Category", "Subcategory", "Description", "State", "Assignment group", "Assigned to",
              "Resolved", "Closed", "Close notes", "Priority", "Location", "Resolution code"]


@pytest.fixture()
def both(client, db_session):
    with twins(client, db_session) as made:
        yield made


def book(*sheets) -> bytes:
    wb = openpyxl.Workbook()
    wb.remove(wb.active)
    for rows in sheets:
        ws = wb.create_sheet()
        for row in rows:
            ws.append(row)
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


def text_file(rows) -> bytes:
    out = io.StringIO()
    csv.writer(out).writerows([["" if v is None else str(v) for v in row] for row in rows])
    return out.getvalue().encode()


def _name(any_: random.Random) -> str:
    name = any_.choice(PEOPLE)
    return any_.choice((name, name, name.upper(), name.lower(), " ".join(reversed(name.split())), name.split()[0], " ".join(name.split()[-2:])))


def _text(any_: random.Random) -> str:
    return any_.choice((" ", " ", ". ", ", ", "\n")).join(_name(any_) if any_.random() < 0.35 else any_.choice(BITS) for _ in range(any_.randint(0, 9)))


def _tickets(any_: random.Random, count: int, blank: set[str] = frozenset()) -> list[list]:
    def when():
        day = datetime(2026, any_.randint(1, 12), any_.randint(1, 28), any_.randint(0, 23), any_.randint(0, 59))
        return any_.choice((day, day.strftime("%d/%m/%Y %H:%M:%S"), day.strftime("%Y-%m-%d %H:%M:%S"), day.strftime("%d/%m/%Y %H:%M"), None, "soon"))

    def row():
        made = {
            "Number": any_.choice([f"INC{any_.randint(1, 60):04}", "", 40123, None]), "Opened": when(), "Caller": any_.choice([_name(any_), None, 7]),
            "Department String": any_.choice(["HR", "", "Finance " * 30]), "Incident Type": any_.choice(["Inquiry/Help", "IT", None]),
            "Category": any_.choice(["Monitoring", "Software", "Facilities", "", None]), "Subcategory": any_.choice(["Licence", None]), "Description": _text(any_),
            "State": any_.choice(["Open", "Closed", True]), "Assignment group": " Desk ", "Assigned to": _name(any_), "Resolved": when(), "Closed": when(),
            "Close notes": _text(any_), "Priority": any_.choice(["3 - Moderate", 3.0, 2.5]), "Location": "L" * 90, "Resolution code": "Solved",
        }
        return [None if name in blank else made[name] for name in SERVICENOW]

    return [SERVICENOW, *(row() for _ in range(count))]


@pytest.mark.parametrize("seed", range(6))
def test_servicenow_exports_one_after_another(both, seed):
    any_ = random.Random(seed)
    both.send("a.xlsx", book(_tickets(any_, 120)))
    # a slimmer export keeps what it does not say; people seen before are found in later texts
    both.send("b.xlsx", book(_tickets(any_, 60, {"Incident Type", "Caller", "Resolved", "Close notes", "Category"}), [["Notes"], ["x"]], _tickets(any_, 5, {"Description"})))
    both.send("c.xlsx", book([["Number", "Short description"], ["INC0003", _text(any_)], ["INC0004", ""]]))
    both.send("servicenow-incident-month-2026-03.xlsx", book([["number", "description", "opened"], ["INC1", "VPN", "03/03/2026 09:00:00"]]))
    both.send("servicenow-incident-month-2026-04.xlsx", book([["number", "description", "opened"], ["INC1", "VPN", "03/03/2026 09:00:00"]]))


@pytest.mark.parametrize("seed", range(6))
def test_exports_of_other_systems(both, seed):
    any_ = random.Random(seed)
    head = ["ID", "Subject", "Requester", "Assignee", "Created at", "Solved at", "Status", "Colour"]
    forms = [("%d/%m/%Y %H:%M", "dmy"), ("%m/%d/%Y", "mdy"), ("%Y-%m-%dT%H:%M:%S+08:00", None), ("%d %b %Y %I:%M %p", None)]
    for system, name in (("zendesk", "a.csv"), ("other", "b.xlsx"), ("zendesk", "c.csv")):
        form, order = any_.choice(forms)
        rows = [[any_.randint(1, 80), _text(any_), _name(any_), _name(any_), datetime(2026, any_.randint(1, 12), any_.randint(1, 28), 5, 7).strftime(form),
                 any_.choice(["", "soon", "2026-05-05"]), "open", "red"] for _ in range(40)]
        rows += [["", "no number", "", "", "", "", "", ""], ["Total: 40", None, None, None, None, None, None, None]]
        blob = text_file([head, *rows]) if name.endswith("csv") else book([head, *rows])
        proposed = both.send(name, blob, INSPECT, system=system)["data"]
        assert proposed["matches"]["number"] == "ID"
        both.send(name, blob, system=system, mapping=json.dumps(proposed["matches"]))  # may ask for the order
        both.send(name, blob, system=system, mapping=json.dumps(proposed["matches"]), dataset="interaction", **({"date_order": order} if order else {}))
        both.send(name, blob, INSPECT, system=system)


def test_two_systems_with_the_same_numbers_stay_apart(both):
    blob = text_file([["ID", "Subject"], ["1", "VPN"], ["2", "Mail"]])
    mapping = json.dumps({"number": "ID", "description": "Subject"})
    assert both.send("a.csv", blob, system="zendesk", mapping=mapping)["data"]["receipt"]["new"] == 2
    assert both.send("b.csv", blob, system="glpi", mapping=mapping)["data"]["receipt"]["new"] == 2
    assert both.send("c.csv", blob, system="glpi", mapping=mapping)["data"]["receipt"]["updated"] == 2
    # what a slimmer file does not say comes from the same system only
    both.send("d.csv", text_file([["ID", "Subject", "State"], ["1", "VPN", "open"]]), system="zendesk", mapping=json.dumps({"number": "ID", "description": "Subject", "state": "State"}))
    both.send("e.csv", blob, system="glpi", mapping=mapping)


def test_surveys(both):
    head = ["Assessment instance", "Document ID", "Metric", "Actual value", "Taken on", "Metric type", "Metric.Min", "Metric.Max", "Created"]
    both.send("a.xlsx", book([SERVICENOW, ["INC1", None, PEOPLE[1], None, None, None, None, "x"]]))
    rows = [["AINST1", "Incident: INC0012399", f"Was {PEOPLE[1]} polite?", 4, "03/04/2026 09:00:00", "Mail a@example.com", 1, "5", None],
            ["AINST1", "x 77", f"Was {PEOPLE[1]} polite?", "1,000", "bad", None, 0, None, "04/04/2026 09:00:00"], ["AINST2", PEOPLE[0], "How?", -1],
            ["AINST3", None, "How?", "text"], ["", None, "How?", 4], ["AINST4", 0, 0, 4], ["AINST5", None, "How?", 4.5, datetime(2026, 4, 5)]]
    receipt = both.send("servicenow-survey-month-2026-04.xlsx", book([SERVICENOW, ["INC9"]], [head, *rows], [["Number", "Description"], ["INC8", "x"]]))["data"]["receipt"]
    assert (receipt["rows"], receipt["new"], receipt["month"]) == (3, 2, "2026-04")
    assert both.send("b.xlsx", book([head, *rows]))["data"]["receipt"]["updated"] == 2


def test_no_name_is_stored_anywhere(both):
    names = PEOPLE[:3]
    rows = [[f"INC{n}", None, names[n % 3], None, None, None, None, f"{names[(n + 1) % 3]} cannot print. Regards, {names[n % 3]}", None, None, names[(n + 2) % 3], None, None, f"Told {names[n % 3].lower()}"]
            for n in range(1200)]  # in three parts
    both.send("a.xlsx", book([SERVICENOW, *rows]))
    organisation = both.client.organisation.id
    tables = [t for (t,) in owner().execute("select table_name from information_schema.columns where table_schema = 'servie' and column_name = 'org_id'")]
    held = "\n".join(str(row) for t in tables for row in owner().execute(f"select * from servie.{t} where org_id = %s", (organisation,))).casefold()
    assert [word for name in names for word in name.casefold().split() if word in held] == []
    assert {r.caller for r in both.db.query(TicketRow)} == {person_id(name) for name in names}


def test_an_organisation_has_a_secret_of_its_own_which_nobody_can_read(client, admin_headers):
    """The harness gives its organisations the self-hosted secret; without that each makes its own."""
    from harness.stack import Organisation, api_address
    import psycopg

    uins = []
    for organisation in (Organisation(), Organisation()):
        with psycopg.connect(api_address(organisation.id), autocommit=True) as db:
            [first] = db.execute("select uin from servie.ticket_uins(array['ann tan'])").fetchone()
            assert db.execute("select uin from servie.ticket_uins(array['ann tan'])").fetchone() == (first,)
            uins.append(first)
            for statement in ("select * from ticket_secrets", "select servie.ticket_pads()", "select servie.hmac_pad('\\x00', 1)", "select servie.ticket_uin('', '', 'x')"):
                with pytest.raises(psycopg.errors.InsufficientPrivilege):
                    db.execute(statement)
    assert uins[0] != uins[1] and person_id("Ann Tan") not in uins
