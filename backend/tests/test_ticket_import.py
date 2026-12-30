"""Tickets from any system: reading a file, settling its dates, checking the match sent back and
remembering it (app.ticket_import, app.ticket_dates, app.ticket_presets)."""
import io
import json
import re
import zipfile
from dataclasses import replace
from datetime import datetime
from pathlib import Path

import openpyxl
import pytest
from fastapi import HTTPException
from sqlalchemy import select

from app import sheets, ticket_import
from app.models import ImportMapping, TicketBatch, TicketRow, User, UserOverride
from app.routes.tickets import DATE_FIELDS, TEXT_LIMITS
from app.ticket_dates import read_date, settle
from app.ticket_import import read_table
from app.ticket_presets import FIELDS, PRESETS, match_headers

INSPECT, UPLOAD = "/api/tickets/import/inspect", "/api/tickets/upload"
MATCH = {"number": "Ticket", "description": "Subject", "opened": "Created"}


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


def _csv(*rows, sep=","):
    return "\r\n".join(sep.join(r) for r in rows).encode()


def _tickets(*created):
    return _csv(["Ticket", "Subject", "Created"], *[[f"T{i}", "VPN", c] for i, c in enumerate(created)])


def _inspect(client, headers, blob, system="other", name="t.csv"):
    return client.post(INSPECT, headers=headers, files={"file": (name, blob)}, data={"system": system})


def _send(client, headers, blob, name="t.csv", mapping=MATCH, system="other", **extra):
    data = {"system": system, **extra}
    if mapping is not None:
        data["mapping"] = mapping if isinstance(mapping, str) else json.dumps(mapping)
    return client.post(UPLOAD, headers=headers, files={"file": (name, blob)}, data=data)


def _rows(blob, name="t.csv"):
    with read_table(blob, name) as table:
        return table.headers, list(table.rows)


def _refused(blob, name="t.csv"):
    with pytest.raises(HTTPException) as e:
        _rows(blob, name)
    assert e.value.status_code == 400
    return e.value.detail


# ---------- reading ----------


@pytest.mark.parametrize("blob", [
    b"\xef\xbb\xbfTicket,Subject\r\n1,Caf\xc3\xa9\r\n",
    "\ufeffTicket\tSubject\n1\tCaf\u00e9\n".encode("utf-16-le"),
    b"Ticket;Subject\n1;Caf\xe9\n",
    b"sep=;\r\nTicket;Subject\r\n1;Caf\xe9\r\n",
    b"Ticket|Subject\n1|Caf\xe9\n",
])
def test_byte_order_marks_separators_and_windows_text_are_read(blob):
    assert _rows(blob) == (["Ticket", "Subject"], [("1", "Caf\u00e9")])


def test_the_separator_is_the_one_that_makes_columns_not_the_most_frequent_mark():
    blob = b"Ticket;Subject\n1;Mail, calendar, phone, all down\n2;Printer\n"
    assert _rows(blob)[1] == [("1", "Mail, calendar, phone, all down"), ("2", "Printer")]


def test_a_quoted_line_break_stays_inside_its_cell():
    headers, rows = _rows(b'Ticket,Subject\r\n1,"line one\r\nline ""two"""\r\n2,next\r\n')
    assert rows == [("1", 'line one\r\nline "two"'), ("2", "next")]


@pytest.mark.parametrize("name, blob, why", [
    ("t.csv", b"Ticket,Subject\n1,a\x00b\n", "not a text file"),
    ("t.csv", b"MZ\x90\x00\x03\x00", "not a text file"),
    ("t.xlsx", b"MZ\x90\x00\x03\x00", "Could not read this file as xlsx"),
    ("t.xlsx", _csv(["Ticket"], ["1"]), "Could not read this file as xlsx"),
    ("t.exe", b"MZ", "Choose an .xlsx or .csv export"),
    ("t.csv", b"Ticket,Subject\n1,\x81\n", "UTF-8"),
    ("t.csv", b"", "empty"),
    ("t.csv", b'Ticket,Subject\n1,"never closed\n2,b\n', "row 2"),
    ("t.csv", b"Ticket,Subject\n1,a,b\n", "Row 2"),
])
def test_a_file_that_cannot_be_read_whole_is_refused(name, blob, why):
    assert why in _refused(blob, name)


def test_a_zip_that_is_not_a_workbook_is_refused():
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("a.txt", "x")
    assert "Could not read this file as xlsx" in _refused(buf.getvalue(), "t.xlsx")


def test_a_title_above_the_headers_and_blank_rows_are_passed_over():
    blob = _xlsx([["Tickets of 2026"], [], ["#", "Title", "State"], [1.0, "VPN", "open"], [], [2, "Mail", None]])
    assert _rows(blob, "t.xlsx") == (["#", "Title", "State"], [(1, "VPN", "open"), (2, "Mail", None)])


def test_sheets_with_the_same_headers_are_one_table_and_another_sheet_is_named():
    head = ["Ticket", "Subject"]
    with read_table(_xlsx([head, ["1", "a"]], [["Notes", "x"]], [head, ["2", "b"]]), "t.xlsx") as table:
        rows = list(table.rows)
    assert (rows, table.other_sheets) == ([("1", "a"), ("2", "b")], ("Sheet1",))


def test_of_two_columns_with_one_name_the_first_is_read_and_a_nameless_one_is_not():
    headers, rows = _rows(b"Ticket,,Subject,Ticket\n1,x,a,9\n")
    assert (headers, rows) == (["Ticket", "Subject"], [("1", "a")])


# ---------- limits ----------


def _with_parts(change, *sheets):
    """A workbook some of whose parts have been changed or added; change maps a name to a function of its XML."""
    out = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(_xlsx(*sheets or [[["Ticket", "Subject"], ["1", "a"]]]))) as src, \
            zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as dst:
        for name in [*src.namelist(), *(n for n in change if n not in src.namelist())]:
            text = src.read(name).decode() if name in src.namelist() else ""
            new = change.get(name, str)(text)
            assert name not in change or new != text
            dst.writestr(name, new)
    return out.getvalue()


SHEET, STRINGS = "xl/worksheets/sheet1.xml", "xl/sharedStrings.xml"


def _shared(texts):
    """The changes that make cell B2 a shared text, as Excel writes them; openpyxl writes texts in the sheet."""
    main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
    kind = "application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"
    return {
        "[Content_Types].xml": lambda t: t.replace("</Types>", f'<Override PartName="/{STRINGS}" ContentType="{kind}"/></Types>'),
        STRINGS: lambda _: f'<sst xmlns="{main}">{texts}</sst>',
        SHEET: lambda t: re.sub(r'<c r="B2".*?</c>', '<c r="B2" t="s"><v>0</v></c>', t),
    }


def _with_sheet(change):
    return _with_parts({SHEET: change})


def _after_header(xml):
    return lambda text: text.replace("</row>", "</row>" + xml, 1)


def test_shared_texts_are_read():
    blob = _with_parts(_shared("<si><t>VPN</t></si>" * 100_000))
    assert _rows(blob, "t.xlsx")[1] == [("1", "VPN")]


def _limit(monkeypatch, **lower):
    monkeypatch.setattr(sheets, "LIMITS", replace(sheets.LIMITS, **lower))


def test_the_limits_are_for_the_whole_workbook(monkeypatch):
    head, one = ["Ticket", "Subject"], ["1", "a"]
    blob = _xlsx(*[[head, one, one, one]] * 3)
    _limit(monkeypatch, scanned=12, rows=9)
    assert len(_rows(blob, "t.xlsx")[1]) == 9
    _limit(monkeypatch, scanned=11)
    assert "too many rows" in _refused(blob, "t.xlsx")
    _limit(monkeypatch, scanned=12, rows=8)
    assert "more than 8 rows" in _refused(blob, "t.xlsx")


@pytest.mark.parametrize("entity", [
    '<!ENTITY a "' + "ha" * 50 + '">' + "".join(f'<!ENTITY {n} "{f"&{p};" * 10}">' for p, n in zip("abcdefgh", "bcdefghi")),
    f'<!ENTITY i SYSTEM "{Path(__file__).as_uri()}">',
])
def test_entities_in_a_workbook_are_neither_expanded_nor_fetched(entity):
    blob = _with_sheet(lambda xml: f"<!DOCTYPE x [{entity}]>" + xml.replace("<t>a</t>", "<t>&i;</t>"))
    assert "Could not read" in _refused(blob, "t.xlsx")


def test_columns_rows_and_cells_are_bounded(monkeypatch):
    most = sheets.LIMITS.columns
    assert "columns" in _refused(_csv(["c"] * (most + 1), ["1"]))
    assert "columns" in _refused(_xlsx([[f"c{i}" for i in range(most + 1)], ["1"]]), "t.xlsx")
    _limit(monkeypatch, rows=3)
    assert len(_rows(_tickets("", "", ""))[1]) == 3
    assert "rows" in _refused(_tickets("", "", "", ""))
    _limit(monkeypatch, cell=5)
    assert _rows(b"Ticket,Subject\n1,abcdefgh\n")[1] == [("1", "abcde")]


def test_a_very_long_csv_cell_is_cut_as_in_a_workbook():
    [[_, text]] = _rows(b"Ticket,Subject\n1," + b"x" * 140_000 + b"\n")[1]
    assert len(text) == sheets.LIMITS.cell


def test_a_row_numbered_far_down_the_sheet_does_not_keep_the_server_busy():
    blob = _with_sheet(lambda xml: xml.replace('r="2"', 'r="999999999"').replace('"A2"', '"A999999999"').replace('"B2"', '"B999999999"'))
    assert "rows" in _refused(blob, "t.xlsx")


def test_the_30_mb_limit_comes_before_parsing(client, manager_headers, monkeypatch):
    monkeypatch.setattr(ticket_import, "read_table", lambda *a: pytest.fail("parsed"))
    big = b"x" * (ticket_import.MAX_BYTES + 1)
    assert _inspect(client, manager_headers, big).status_code == 413
    assert _send(client, manager_headers, big).status_code == 413


# ---------- dates ----------


@pytest.mark.parametrize("text, day_first, month_first", [
    ("03/04/2026", datetime(2026, 4, 3), datetime(2026, 3, 4)),
    ("25/12/2026 09:05", datetime(2026, 12, 25, 9, 5), None),
    ("12/25/26 2:03 PM", None, datetime(2026, 12, 25, 14, 3)),
    ("5.5.2026", datetime(2026, 5, 5), datetime(2026, 5, 5)),
    ("31/02/2026", None, None),
    ("2026-02-30", None, None),
    ("26-12-25", None, None),
    ("yesterday", None, None),
    ("46000", None, None),
    *[(t, d, d) for t, d in [
        ("2026-12-03", datetime(2026, 12, 3)),
        ("2026/12/03 08:15:30.123", datetime(2026, 12, 3, 8, 15, 30)),
        ("2026-12-03T08:15:00+08:00", datetime(2026, 12, 3, 0, 15)),
        ("2026-12-03 08:15:00 UTC", datetime(2026, 12, 3, 8, 15)),
        ("21/Dec/26 2:03 PM", datetime(2026, 12, 21, 14, 3)),
        ("Dec 21, 2026 12:00 AM", datetime(2026, 12, 21)),
        ("21 December 2026", datetime(2026, 12, 21)),
        ("Mon, 21 Dec 2026 10:00:00 +0000", datetime(2026, 12, 21, 10)),
    ]],
])
def test_a_date_is_read_both_ways_or_as_the_one_it_must_be(text, day_first, month_first):
    assert read_date(text) == (day_first, month_first)  # the starter pack's zone is UTC


@pytest.mark.parametrize("dates, order", [
    (["03/04/2026"], "ambiguous"),
    (["03/04/2026", "25/12/2026"], "dmy"),
    (["03/04/2026", "12/25/2026"], "mdy"),
    (["25/12/2026", "12/25/2026"], "ambiguous"),
    (["2026-04-03"], "iso"),
    ([], "iso"),
])
def test_the_order_of_a_file(client, manager_headers, dates, order):
    data = _inspect(client, manager_headers, _tickets(*dates)).json()["data"]
    assert data["date_order"] == order


def test_every_row_settles_the_order_not_only_the_sample(client, manager_headers):
    blob = _tickets(*["03/04/2026"] * 400, "25/12/2026", "31/02/2026", "soon")
    data = _inspect(client, manager_headers, blob).json()["data"]
    assert (len(data["sample"]), data["rows"], data["date_order"]) == (5, 403, "dmy")
    assert data["dates"]["Created"] == {"day_first": 1, "month_first": 0, "either": 400, "clear": 0, "unreadable": 2}


def test_a_column_with_no_readable_date_is_counted_and_an_empty_one_has_no_counts(client, manager_headers):
    blob = _csv(["Ticket", "Created", "Closed"], ["T1", "21 d\u00e9c. 2026", ""], ["T2", "31/02/2026", ""])
    data = _inspect(client, manager_headers, blob).json()["data"]
    assert data["dates"]["Created"] == {"day_first": 0, "month_first": 0, "either": 0, "clear": 0, "unreadable": 2}
    assert "Closed" not in data["dates"]


def test_settle_needs_evidence():
    assert settle([{"day_first": 0, "month_first": 0, "either": 1, "clear": 9, "unreadable": 0}]) == "ambiguous"


# ---------- inspect ----------


def test_inspect_proposes_a_match_and_saves_nothing(client, db_session, manager_headers):
    blob = _xlsx([["Issue key", "Summary", "Created", "Story"], ["DESK-1", "VPN", datetime(2026, 12, 3, 8, 15), "x" * 900]])
    resp = _inspect(client, manager_headers, blob, "jira-service-management", "t.xlsx")
    assert resp.status_code == 200, resp.text
    data = resp.json()["data"]
    assert data["headers"] == ["Issue key", "Summary", "Created", "Story"]
    assert data["matches"] == {"number": "Issue key", "description": "Summary", "opened": "Created"}
    assert (data["dataset"], data["date_order"], data["remembered"]) == ("incident", "iso", False)
    assert data["sample"][0][:3] == ["DESK-1", "VPN", "2026-12-03 08:15:00"] and len(data["sample"][0][3]) == 200
    assert [db_session.scalars(select(m)).all() for m in (TicketBatch, TicketRow, ImportMapping)] == [[], [], []]


def test_both_routes_need_the_permission_to_upload(client, db_session, engineer_headers):
    blob = _tickets("2026-04-03")

    def codes():
        return [r.status_code for r in (
            _inspect(client, engineer_headers, blob), _send(client, engineer_headers, blob),
            client.get("/api/tickets/import/systems", headers=engineer_headers),
            client.post(UPLOAD, headers=engineer_headers, files={"file": ("a.xlsx", b"x")}))]

    assert _inspect(client, {}, blob).status_code == 401
    assert codes() == [200, 201, 200, 400]
    user_id = db_session.scalar(select(User.id).where(User.email.like("eng@%")))
    db_session.add(UserOverride(user_id=user_id, module="tickets", level="view", scope=None))
    db_session.commit()
    assert codes() == [403] * 4


def test_an_upload_key_cannot_inspect(client, admin_headers):
    token = client.post("/api/upload-keys", json={"name": "Nightly"}, headers=admin_headers).json()["data"]["token"]
    key = {"Authorization": f"Bearer {token}"}
    assert _inspect(client, key, _tickets("2026-04-03")).status_code == 401
    assert _send(client, key, _tickets("2026-04-03")).status_code == 201


def test_the_systems_are_listed_with_another_system_last(client, manager_headers):
    listed = client.get("/api/tickets/import/systems", headers=manager_headers).json()["data"]
    assert [s["key"] for s in listed] == list(PRESETS) and listed[-1] == {"key": "other", "name": "Another system", "logo": None}


# ---------- presets ----------


def test_presets_name_their_source_and_only_known_fields():
    assert set(FIELDS) == {*TEXT_LIMITS, *DATE_FIELDS}
    for key, p in PRESETS.items():
        assert p.key == key and set(p.aliases) <= set(FIELDS)
        assert p.source.startswith("https://") if p.aliases else True


def test_every_logo_is_only_a_picture_and_is_in_the_notices():
    root = Path(__file__).parents[2]
    logos, notices = root / "frontend/public/systems", (root / "NOTICE.md").read_text("utf-8")
    assert {p.logo for p in PRESETS.values() if p.logo} == {f.name for f in logos.iterdir()}
    for key, p in PRESETS.items():
        if p.logo:
            assert f"| {p.name} |" in notices and f"`{p.logo}`" in notices
            if p.logo.endswith(".svg"):
                text = (logos / p.logo).read_text("utf-8").replace('xmlns="http://www.w3.org/2000/svg"', "")
                assert not re.search(r"<(script|style|foreignObject|image|use|metadata)|\son\w+=|href|https?:", text, re.I), key


def test_a_whole_servicenow_export_is_matched_by_its_names_and_the_common_ones():
    names = {"number": "Number", "description": "Short description", "caller": "Opened for", "opened": "Opened",
             "resolved_at": "Resolved", "closed_at": "Closed", "location": "Location",
             "resolution_notes": "Resolution notes", "close_code": "Resolution code"}
    assert match_headers("servicenow", names.values()) == names


def test_a_preset_wins_over_automatic_matching_and_a_column_is_used_once():
    assert match_headers("solarwinds", ["Title", "Number", "Description"])["description"] == "Description"
    assert match_headers("zendesk", ["ID", "Subject", "Requester"]) == {"number": "ID", "description": "Subject", "caller": "Requester"}
    assert match_headers("other", ["TICKET_ID", "subject"]) == {"number": "TICKET_ID", "description": "subject"}
    assert match_headers("other", ["Colour"]) == {}
    for p in PRESETS:
        used = list(match_headers(p, ["Number", "ID", "Summary", "Subject", "Title", "Status", "State", "Created"]).values())
        assert len(used) == len(set(used))


# ---------- upload ----------


def test_an_upload_with_a_match_stores_the_tickets(client, db_session, manager_headers):
    blob = _csv(["Ticket", "Subject", "Created", "Colour"], ["T1", "=1+1", "25/12/2026 09:00", "red"],
                ["T2", "Mail", "31/02/2026", ""], ["", "no number", "", ""], ["Timezone: UTC", "", "", ""])
    resp = _send(client, manager_headers, blob, dataset="interaction")
    assert resp.status_code == 201, resp.text
    receipt = resp.json()["data"]["receipt"]
    assert (receipt["rows"], receipt["unparsed_dates"], receipt["skipped_rows"]) == (2, 1, 2)
    assert (receipt["dataset"], receipt["ignored_columns"]) == ("interaction", ["Colour"])
    rows = db_session.scalars(select(TicketRow).order_by(TicketRow.id)).all()
    assert [(r.number, r.description, r.opened) for r in rows] == [
        ("T1", "=1+1", datetime(2026, 12, 25, 9)), ("T2", "Mail", None)]


def test_a_cell_that_begins_with_an_equals_sign_is_written_back_as_text(client, manager_headers):
    blob = _csv(["Ticket", "Subject"], ["=T1", '"=HYPERLINK(""http://example.com"")"'])
    assert _send(client, manager_headers, blob, mapping={"number": "Ticket", "description": "Subject"}).status_code == 201
    got = client.get("/api/tickets/download", headers=manager_headers)
    ws = openpyxl.load_workbook(io.BytesIO(got.content)).active
    cells = {ws.cell(1, c).value: ws.cell(2, c) for c in range(1, ws.max_column + 1)}
    assert (cells["Number"].value, cells["Number"].data_type) == ("=T1", "s")
    assert (cells["Description"].value, cells["Description"].data_type) == ('=HYPERLINK("http://example.com")', "s")


def test_dates_that_read_both_ways_need_an_answer(client, db_session, manager_headers):
    blob = _tickets("03/04/2026")
    resp = _send(client, manager_headers, blob)
    assert resp.status_code == 422 and "date_order" in resp.text
    assert db_session.scalars(select(TicketBatch)).all() == []
    assert _send(client, manager_headers, blob, date_order="iso").status_code == 422
    assert _send(client, manager_headers, blob, date_order="mdy").status_code == 201
    assert db_session.scalar(select(TicketRow.opened)) == datetime(2026, 3, 4)


def test_an_answer_against_the_file_is_refused(client, manager_headers):
    resp = _send(client, manager_headers, _tickets("03/04/2026", "25/12/2026"), date_order="mdy")
    assert resp.status_code == 422 and "day first" in resp.text


def test_dates_of_both_orders_are_counted_not_guessed(client, db_session, manager_headers):
    blob = _tickets("25/12/2026", "12/25/2026", "03/04/2026")
    resp = _send(client, manager_headers, blob)
    assert resp.status_code == 422 and "1 date is day first and 1 is month first" in resp.text
    receipt = _send(client, manager_headers, blob, date_order="dmy").json()["data"]["receipt"]
    assert receipt["unparsed_dates"] == 1
    opened = db_session.scalars(select(TicketRow.opened).order_by(TicketRow.id)).all()
    assert opened == [datetime(2026, 12, 25), None, datetime(2026, 4, 3)]


@pytest.mark.parametrize("change, names", [
    ({"mapping": {"description": "Subject"}}, "number"),
    ({"mapping": {"number": "Ticket"}}, "description"),
    ({"mapping": {**MATCH, "colour": "Subject"}}, "colour"),
    ({"mapping": {**MATCH, "caller": "Requester"}}, "Requester"),
    ({"mapping": {**MATCH, "caller": 5}}, "mapping"),
    ({"mapping": {**MATCH, "\ud800": "Ticket"}}, "Unknown field"),
    ({"mapping": {**MATCH, "number": "\ud800"}}, "no column"),
    ({"mapping": "{"}, "mapping"),
    ({"mapping": "[" * 100_000}, "mapping"),
    ({"mapping": "[]"}, "mapping"),
    ({"mapping": None, "date_order": "dmy"}, "mapping"),
    ({"mapping": ""}, "mapping"),
    ({"system": "nosuch"}, "nosuch"),
    ({"dataset": "survey"}, "survey"),
    ({"date_order": "ymd"}, "ymd"),
])
def test_a_match_the_file_does_not_bear_out_is_refused_by_name(client, db_session, manager_headers, change, names):
    resp = _send(client, manager_headers, _tickets("2026-04-03"), **change)
    assert (resp.status_code, names in resp.text) == (422, True), resp.text
    assert db_session.scalars(select(TicketBatch)).all() == []


def test_a_number_too_long_to_keep_and_a_file_with_no_tickets_are_refused(client, manager_headers):
    long = _csv(["Ticket", "Subject"], ["9" * 41, "a"])
    two = {"number": "Ticket", "description": "Subject"}
    assert "ticket number" in _send(client, manager_headers, long, mapping=two).text
    none = _send(client, manager_headers, _csv(["Ticket", "Subject"], ["", "a"]), mapping=two)
    assert none.status_code == 422 and "No row in this file has a ticket number" in none.text


def test_inspect_refuses_an_unknown_system(client, manager_headers):
    resp = _inspect(client, manager_headers, _tickets("2026-04-03"), "nosuch")
    assert resp.status_code == 422 and "nosuch" in resp.text


# ---------- remembering ----------


def test_a_match_is_remembered_for_its_system_and_headers_and_only_proposed(client, db_session, manager_headers):
    mine = {"number": "Ticket", "description": "Created"}
    blob = _csv(["Ticket", "Subject", "Created"], ["T1", "a", "03/04/2026"])
    assert _send(client, manager_headers, blob, mapping={**mine, "opened": "Created"}, date_order="dmy", dataset="interaction").status_code == 201
    other_rows = _csv(["Created", "Ticket", "Subject"], ["05/06/2026", "T2", "b"])
    again = _inspect(client, manager_headers, other_rows).json()["data"]
    assert (again["remembered"], again["matches"]) == (True, {**mine, "opened": "Created"})
    assert (again["date_order"], again["remembered_order"], again["dataset"]) == ("ambiguous", "dmy", "interaction")
    assert _inspect(client, manager_headers, other_rows, "zendesk").json()["data"]["remembered"] is False
    assert _inspect(client, manager_headers, _csv(["Ticket", "Subject"], ["1", "a"])).json()["data"]["remembered"] is False
    # the next confirmation replaces it
    assert _send(client, manager_headers, blob, date_order="mdy").status_code == 201
    db_session.expire_all()
    [kept] = db_session.scalars(select(ImportMapping)).all()
    assert (json.loads(kept.mapping), kept.date_order) == (MATCH, "mdy")
