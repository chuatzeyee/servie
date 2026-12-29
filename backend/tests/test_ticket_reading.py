"""An uploaded file is read by a process of its own, within limits (app.sheets, app.sheet_reader): what a
hostile file costs, what is left afterwards, and that everyone else is still answered."""
import asyncio
import gc
import io
import json
import os
import re
import subprocess
import sys
import threading
import time
import tracemalloc
from dataclasses import asdict, replace
from datetime import date, datetime, timedelta
from datetime import time as clock_time
from pathlib import Path

import httpx
import openpyxl
import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine, event, select

from app import sheet_reader, sheets, ticket_import, ticket_surveys
from app.config import Settings
from app.db import Base
from app.models import ImportMapping, SurveyResult, TicketBatch, TicketRow
from app.routes import tickets
from app.ticket_people import person_id
from app.tickets import Classification
from tests.test_ticket_import import INSPECT, SHEET, UPLOAD, _after_header, _csv, _inspect, _send, _shared, _tickets, _with_parts, _xlsx
from tests.test_ticket_upload_unchanged import test_an_upload_without_a_match_stores_what_it_always_stored as stores_what_it_always_stored

STYLES = "xl/styles.xml"
EMOJI = "\U0001f600"
TWO = {"number": "Ticket", "description": "Subject"}
MB = 1024 * 1024


@pytest.fixture()
def engine(tmp_path):
    """A file with the pool the server has: requests at the same time must not run out of connections."""
    eng = create_engine(f"sqlite:///{tmp_path}/t.db", connect_args={"check_same_thread": False})
    event.listen(eng, "connect", lambda conn, _: conn.execute("PRAGMA synchronous=OFF"))  # quick to make
    Base.metadata.create_all(eng)
    yield eng
    eng.dispose()


@pytest.fixture(autouse=True)
def started(monkeypatch):
    """Every process started, each of which must have ended, and been waited for, with its request."""
    found = []

    class Spy(subprocess.Popen):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, **kwargs)
            found.append((self, kwargs))

    monkeypatch.setattr(sheets.subprocess, "Popen", Spy)
    yield found
    assert [p.returncode for p, _ in found if p.returncode is None] == []


@pytest.fixture()
def limits(monkeypatch):
    return lambda **lower: monkeypatch.setattr(sheets, "LIMITS", replace(sheets.LIMITS, **lower))


def _nothing_stored(db):
    db.expire_all()
    return [db.scalars(select(m)).all() for m in (TicketBatch, TicketRow, ImportMapping)] == [[], [], []]


def _three_ways(client, headers, blob, name="t.xlsx"):
    """Inspected, uploaded with a match, and uploaded without one."""
    return [_inspect(client, headers, blob, name=name), _send(client, headers, blob, name, TWO),
            client.post(UPLOAD, headers=headers, files={"file": (name, blob)})]


def _cells(xml):
    return {SHEET: _after_header(f"<row>{xml}</row>")}


def _ranges(tag, inner=""):
    where = " ".join(f"A{i}:B{i}" for i in range(1, 2000))
    return f'<{tag} sqref="{where}">{inner}</{tag}>' * 600


def _after_rows(xml):
    return {SHEET: lambda t: t.replace("</sheetData>", "</sheetData>" + xml)}


def _styles(tag, count):
    return {STYLES: lambda t: re.sub(rf"<{tag}.*</{tag}>", f"<{tag}>" + ("<xf/>" if tag == "cellXfs" else "<font/>") * count + f"</{tag}>", t)}


# Ten seconds of work with Python 3.12, so that a fast computer does not finish it within the limits below either
SLOW = _with_parts(_styles("cellXfs", 450_000), [["Ticket", "Subject", "Number", "Description"], ["1", "a", "1", "a"]])


# ---------- hostile files ----------


@pytest.mark.parametrize("change", [
    _cells(f'<c t="inlineStr"><is><t>{"a" * 900_000}{EMOJI}</t></is></c>' * 50),
    _cells(f'<c x="{"a" * 900_000}{EMOJI}"/>' * 50),
    _cells("<c/>" * 400_000),
    _styles("cellXfs", 300_000),
    _styles("fonts", 300_000),
], ids=["texts", "attributes", "cells", "xf", "font"])
def test_a_small_file_that_grows_in_memory_stops_at_the_limit(client, db_session, manager_headers, limits, change):
    limits(memory=100 * MB)
    blob = _with_parts(change)
    assert len(blob) < 200_000
    resp = client.post(UPLOAD, headers=manager_headers, files={"file": ("t.xlsx", blob)})
    assert (resp.status_code, resp.json()["detail"]) == (400, sheets.TOO_BIG)
    assert _nothing_stored(db_session)


def test_a_file_that_takes_minutes_stops_at_the_limit(client, db_session, manager_headers, limits):
    limits(seconds=1)
    assert len(SLOW) < 20_000
    began = time.monotonic()
    for resp in _three_ways(client, manager_headers, SLOW):
        assert (resp.status_code, resp.json()["detail"]) == (400, sheets.TOO_SLOW)
    assert time.monotonic() - began < 8
    assert _nothing_stored(db_session)


def test_a_file_that_uses_up_its_processor_time_is_told_so(client, manager_headers, limits):
    limits(processor=1, seconds=30)
    resp = _inspect(client, manager_headers, SLOW, name="t.xlsx")
    assert (resp.status_code, resp.json()["detail"]) == (400, sheets.TOO_SLOW)


@pytest.mark.parametrize("xml", [
    _ranges("conditionalFormatting", '<cfRule type="expression" priority="1"/>'),
    "<dataValidations>" + _ranges("dataValidation") + "</dataValidations>",
], ids=["formatting", "validation"])
def test_rules_after_the_rows_cost_nothing(xml):
    blob = _with_parts(_after_rows(xml))
    began = time.monotonic()
    with sheets.read(blob, "xlsx") as found:
        assert len(list(found)) == 2
    assert time.monotonic() - began < 5


def test_the_server_keeps_no_more_text_than_its_limit(client, db_session, manager_headers, limits):
    limits(held=20 * MB)
    rows = [[f"T{i}", "a" * 32_000 + EMOJI] for i in range(300)]  # 10 MB sent, 38 MB held
    blob = _xlsx([["Number", "Description"], *rows])
    two = {"number": "Number", "description": "Description"}
    for resp in (_send(client, manager_headers, blob, "t.xlsx", two), client.post(UPLOAD, headers=manager_headers, files={"file": ("t.xlsx", blob)})):
        assert (resp.status_code, resp.json()["detail"]) == (400, sheets.TOO_MUCH_TEXT)
    assert _nothing_stored(db_session)
    assert _inspect(client, manager_headers, blob, name="t.xlsx").json()["data"]["rows"] == 300  # keeps five


@pytest.mark.parametrize("url, data", [(INSPECT, {"system": "other"}), (UPLOAD, {"mapping": json.dumps(TWO)}), (UPLOAD, {})],
                         ids=["inspect", "match", "no match"])
@pytest.mark.parametrize("ends", ["refused", "failed", "stored"])
def test_nothing_of_a_file_stays_in_memory_after_its_import(client, manager_headers, limits, monkeypatch, url, data, ends):
    """Without waiting for Python's collector of cycles, which may let many imports pass before it runs."""
    limits(held=3 * MB if ends == "refused" else 64 * MB)
    text = "a" * 32_000 + EMOJI  # 128 KB each as Python keeps it
    rows = [["Ticket", "Subject", "Number", "Description"], *[[f"T{i}", text, f"T{i}", text] for i in range(40)]]
    blob = _with_parts({"xl/media/noise.bin": lambda _: os.urandom(MB).hex()}, rows)  # the file itself is over 1 MB
    if ends == "refused" and url == INSPECT:  # which keeps five rows, so it is refused for a row it cannot read
        blob = _with_parts({"xl/media/noise.bin": lambda _: os.urandom(MB).hex(),
                            SHEET: lambda t: t.replace("</sheetData>", "<row><c><v>x</v></c></row></sheetData>")}, rows)
    monkeypatch.setattr(tickets, "classify", lambda *_: Classification("Issue", "T", ""))  # takes seconds over such texts
    if ends == "failed":
        monkeypatch.setattr(ticket_import if url == INSPECT else tickets, "_remembered" if url == INSPECT else "_save_tickets",
                            lambda *_: 1 / 0)

    def send():
        try:
            return client.post(url, headers=manager_headers, files={"file": ("t.xlsx", blob)}, data=data).status_code
        except ZeroDivisionError:
            return 500

    send()  # what is loaded once
    gc.collect()
    gc.disable()
    tracemalloc.start()
    try:
        answers = [send(), send()]
        # but for the request as the test's own client keeps it (newer Starlette brings httpx2)
        kept = tracemalloc.take_snapshot().filter_traces([tracemalloc.Filter(False, "*/httpx*/*")]).statistics("lineno")
    finally:
        tracemalloc.stop()
        gc.enable()
    assert answers == [{"refused": 400, "failed": 500, "stored": 200 if url == INSPECT else 201}[ends]] * 2
    assert sum(k.size for k in kept) < MB, kept[:3]


def test_an_absurd_zip_is_refused_before_it_is_opened(client, manager_headers, limits):
    limits(unpacked=5 * MB)
    for resp in _three_ways(client, manager_headers, _with_parts({"xl/media/pad.bin": lambda _: "x" * 6 * MB})):
        assert resp.status_code == 400 and "too large when unpacked" in resp.text


def test_a_csv_is_read_within_the_same_limits(client, manager_headers, limits):
    blob = _csv(["Ticket", "Subject"], *[[f"T{i}", "a" * 32_000 + EMOJI] for i in range(600)])
    limits(memory=120 * MB)
    assert _inspect(client, manager_headers, blob).json()["detail"] == sheets.TOO_BIG


def test_the_largest_csv_that_names_its_separator_is_read():
    """Each letter takes four bytes once there is an emoji, so the text may not be held three times."""
    rows = ",".join(["T1", "a" * 32_000]) + "\n"
    blob = ("sep=,\nTicket,Subject\nT0," + EMOJI + "\n" + rows * (int(29.5 * MB) // len(rows))).encode()
    assert 29 * MB < len(blob) < 30 * MB
    with sheets.read(blob, "csv") as found:
        lines = list(found)
    assert lines[0] == (True, (["Ticket", "Subject"], [])) and lines[1][1] == ("T0", EMOJI)
    assert len(lines) == 2 + int(29.5 * MB) // len(rows)


def test_rows_are_bounded_in_an_upload_without_a_match(client, db_session, manager_headers, limits):
    blob = _xlsx([["Number", "Description"], *[[f"INC{i}", "a"] for i in range(4)]])
    limits(rows=3)
    resp = client.post(UPLOAD, headers=manager_headers, files={"file": ("t.xlsx", blob)})
    assert resp.status_code == 400 and "more than 3 rows" in resp.text
    limits(rows=4)
    assert client.post(UPLOAD, headers=manager_headers, files={"file": ("t.xlsx", blob)}).status_code == 201


# ---------- ordinary files ----------


def test_tickets_stored_in_parts_are_the_ones_stored_at_once(client, db_session, manager_headers, monkeypatch):
    monkeypatch.setattr(tickets, "CHUNK", 1)
    stores_what_it_always_stored(client, db_session, manager_headers)
    # twice in one file, without its caller: both keep the one from before this file, not from its first row
    twice = _xlsx([["Number", "Description"], ["INC001", "a"], ["INC001", "b"]])
    resp = client.post(UPLOAD, headers=manager_headers, files={"file": ("d.xlsx", twice)})
    receipt = resp.json()["data"]["receipt"]
    assert (receipt["rows"], receipt["new"], receipt["updated"]) == (2, 0, 2)
    kept = db_session.scalars(select(TicketRow).order_by(TicketRow.id.desc()).limit(2)).all()
    assert [(r.description, r.caller) for r in kept] == [("b", person_id("Ann Lee")), ("a", person_id("Ann Lee"))]


def test_a_survey_is_stored_in_parts_too(client, db_session, manager_headers, monkeypatch):
    monkeypatch.setattr(ticket_surveys, "LOOKUP_CHUNK", 1)
    head = ["Assessment instance", "Metric", "Actual value"]

    def receipt(*rows):
        found = client.post(UPLOAD, headers=manager_headers, files={"file": ("s.xlsx", _xlsx([["Number", "Description"], ["1", "a"]], [head, *rows]))})
        return [found.json()["data"]["receipt"][k] for k in ("dataset", "new", "updated")]

    assert receipt(["A1", "How was it?", 4], ["A2", "How was it?", 5]) == ["survey", 2, 0]
    assert receipt(["A1", "How was it?", 1], ["A3", "How was it?", 5]) == ["survey", 1, 1]
    assert sorted(db_session.scalars(select(SurveyResult.value))) == [1, 5, 5]
    assert db_session.scalars(select(TicketBatch)).all() == []


def test_a_link_on_every_ticket_number_is_no_reason_to_refuse():
    links = "".join(f'<hyperlink ref="A{i}" location="x" display="T{i}"/>' for i in range(2, 55_002))
    rows = "".join(f'<row><c t="inlineStr"><is><t>T{i}</t></is></c><c><v>{i}</v></c></row>' for i in range(54_999))  # with the header, 55,000
    blob = _with_parts({SHEET: lambda t: _after_header(rows)(t).replace("</sheetData>", f"</sheetData><hyperlinks>{links}</hyperlinks>")})
    with sheets.read(blob, "xlsx") as found:
        assert sum(1 for _ in found) == 55_000


def test_values_arrive_as_openpyxl_gives_them():
    row = ["text", " \u00e9 \u2028 " + EMOJI, "line\nbreak", "=1+1", 40123, -7, 12.5, 1e300, True, False, None,
           datetime(2026, 12, 3, 8, 15, 30), datetime(1900, 1, 5), date(2026, 12, 3), clock_time(8, 15), timedelta(days=2, hours=3), "end"]
    blob = _with_parts({SHEET: lambda t: t.replace("</row></sheetData>", '<c t="d"><v>2026-12-03</v></c><c t="e"><v>#N/A</v></c><c><v>7.0</v></c></row></sheetData>')},
                       [["Number"], row])
    wb = openpyxl.load_workbook(io.BytesIO(blob), read_only=True, data_only=True)
    wb.worksheets[0].reset_dimensions()
    [_, expected] = wb.worksheets[0].iter_rows(values_only=True)
    with sheets.read(blob, "raw") as found:
        [(head, names), (body, got)] = found
    assert (head, names, body) == (True, ("Number",), False)
    assert [(type(v), v) for v in got] == [(type(v), v) for v in expected]


def test_rows_are_the_ones_openpyxl_gives():
    texts = "<si><t>one</t></si><si><r><t>two </t></r><r><t>parts</t></r></si><si><t/></si>"
    messy = """<row r="4" ht="20"><c r="B4" t="s"><v>1</v></c><c r="AB4" t="s"><v>0</v></c><c r="AA4" t="s"/><c/></row>
        <row r="2"><c><v>9</v></c></row>
        <row r="5"><c t="inlineStr"><is><r><t>a</t></r><r><t>b</t></r></is></c><c t="inlineStr"><is><t/></is></c><c t="inlineStr"/><c t="s"><v>2</v></c></row>
        <row r="7.0"><c r="C7" t="str"><v>sum</v></c><c r="A7"><v>1.50</v></c><c><f>1+1</f><v>2</v></c><c t="b"><v>1</v></c></row>
        <row r="8"/><row r="9"><c r="A9" t="inlineStr"><is><t xml:space="preserve"> kept </t><rPh sb="0" eb="1"><t>no</t></rPh></is></c></row>"""
    change = _shared(texts)
    whole = change[SHEET]
    blob = _with_parts({**change, SHEET: lambda t: whole(t).replace("</sheetData>", messy + "</sheetData>")})
    ws = openpyxl.load_workbook(io.BytesIO(blob), read_only=True, data_only=True).worksheets[0]
    ws.reset_dimensions()
    expected = [tuple(row) for row in ws.iter_rows(values_only=True)]
    assert len(expected) == 9 and ("ab", "", None, "") in expected
    assert list(sheet_reader._rows(ws)) == expected


# ---------- the process ----------


def test_the_process_gets_no_secret_and_nothing_of_the_app(monkeypatch, started):
    monkeypatch.setenv("SECRET_KEY", "example-secret")
    with sheets.read(_xlsx([["a"], ["b"]]), "raw") as found:
        assert len(list(found)) == 2
    [(process, kwargs)] = started
    assert set(kwargs["env"]) <= {"SYSTEMROOT", "LD_LIBRARY_PATH"} and "preexec_fn" not in kwargs
    assert "example-secret" not in " ".join(process.args) and "-I" in process.args
    assert not re.search(r"^\s*(from|import) app\b", Path(sheet_reader.__file__).read_text(), re.M)


def _instead(monkeypatch, tmp_path, code):
    program = tmp_path / "reader.py"
    program.write_text("import os, sys, time\nout = sys.stdout.buffer\n" + code)
    monkeypatch.setattr(sheets, "READER", program)


@pytest.mark.parametrize("code, why", [
    ("os.kill(os.getpid(), 11)", "TOO_BIG"),  # crashed
    ("sys.stdin.buffer.read(); sys.exit(0)", "TOO_BIG"),  # ended without saying it had finished
    ("out.write(b'H[\"a\"]\\nR[\"b\"]\\nR[\"c')", "TOO_BIG"),  # cut off in a row
    ("out.write(b'H[\"a\"]\\nR[\"bE\"too much\"\\n')", "TOO_BIG"),  # a refusal in the middle of a row
    ("out.write(b'H[\"a\"]\\nR[\"\\xff\"]\\n')", "TOO_BIG"),  # not text
    ("out.write(b'H[\"a\"]\\nR[{\"b\":1}]\\n')", "TOO_BIG"),  # a value it does not know
    ("time.sleep(60)", "TOO_SLOW"),  # does not even take the file
    ("sys.stdin.buffer.read(); out.write(b'H[\"a\"]\\n'); out.flush(); time.sleep(60)", "TOO_SLOW"),
    ("sys.stdin.buffer.read(); out.write(b'H[\"' + b'a' * 9_000_000)", "TOO_BIG"),  # one endless row
    ("sys.stdin.buffer.read(); out.write(b'H[\"a\"]\\n')\nwhile True: out.write(b'R[\"' + b'a' * 60_000 + b'\"]\\n')", "TOO_MUCH_TEXT"),
])
def test_whatever_the_process_does_the_answer_is_plain(client, db_session, manager_headers, limits, monkeypatch, tmp_path, code, why):
    limits(seconds=1, sent=20 * MB)
    _instead(monkeypatch, tmp_path, code)
    blob = _xlsx([["Number", "Description"], ["1", "x" * 200_000]])
    resp = client.post(UPLOAD, headers=manager_headers, files={"file": ("t.xlsx", blob)})
    assert (resp.status_code, resp.json()["detail"]) == (400, getattr(sheets, why))
    assert _nothing_stored(db_session)


LINUX = pytest.mark.skipif(not Path("/proc/self/statm").exists(), reason="only Linux tells how much memory is used")
GROW = """
import json, signal, sys, time
from app import sheet_reader
from app.sheet_reader import Watch
held = []
def grow(mb):
    for _ in range(mb):
        held.append(bytearray(1024 * 1024))
        time.sleep(0.001)
def used():
    return int(open("/proc/self/statm").read().split()[0]) * 4096 >> 20
"""


def _program(code, *args):
    return subprocess.Popen([sys.executable, "-c", GROW + code, *args], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                            stderr=subprocess.PIPE, cwd=Path(sheets.__file__).parents[1])


@LINUX
def test_the_watch_stops_short_of_the_limit_again_and_again_until_it_is_switched_off():
    """A library may swallow the first MemoryError."""
    out, err = _program("""
limit = used() + 200
watch = Watch(limit << 20)
watch.start()
for _ in range(3):
    try:
        grow(400)
        print("not stopped")
    except MemoryError:
        print("stopped", used() < limit)
watch.stop()
grow(100)
print("off", signal.getitimer(signal.ITIMER_REAL))
""").communicate(timeout=60)
    assert out.decode().splitlines() == ["stopped True"] * 3 + ["off (0.0, 0.0)"], err


@LINUX
def test_a_look_that_is_interrupted_by_the_next_one_does_no_harm():
    """On a busy server the clock may go off again before the last look has ended."""
    out, err = _program("""
watch = Watch((used() + 400) << 20)
watch.start()
for line in range(20):  # the next one comes before this line of the first
    seen = [0]
    def at(frame, event, _, line=line):
        if frame.f_code.co_name == "_look" and event == "line":
            seen[0] += 1
            if seen[0] == line + 1:
                sys.settrace(None)
                watch._look()
        return at
    sys.settrace(at)
    watch._look()
    sys.settrace(None)
print("done")
""").communicate(timeout=60)
    assert out == b"done\n", err


@LINUX
def test_the_watch_waits_until_a_row_is_written():
    out, err = _program("""
class Slow:
    def write(self, line):
        watch.most = 0  # from here on, too much
        for part in line:
            time.sleep(0.02)
            print("wrote", part)
watch = Watch((used() + 50) << 20)
watch.start()
try:
    watch.write(Slow(), "abc")
    print("not stopped")
except MemoryError:
    print("stopped")
""").communicate(timeout=60)
    assert out.decode().split("\n")[:-1] == ["wrote a", "wrote b", "wrote c", "stopped"], err


@LINUX
def test_every_row_arrives_whole_when_the_memory_runs_out_during_a_write():
    asked = {"kind": "raw", "library": "/", "limits": {"processor": 60, "row": 4 * MB}}
    out, err = _program("""
class Slow:
    def write(self, line):
        sys.__stdout__.buffer.write(line[:len(line) // 2])
        if b"R" == line[:1]:
            grow(100)
        time.sleep(0.05)
        sys.__stdout__.buffer.write(line[len(line) // 2:])
    def flush(self):
        sys.__stdout__.buffer.flush()
class Out:
    buffer = Slow()
def rows(blob, limits):
    yield "H", ["a"]
    for i in range(100):
        yield "R", [i]
sheet_reader.READERS["raw"] = rows
sheet_reader.limit_self = lambda *_: None
asked = json.loads(sys.argv[1])
asked["limits"]["memory"] = (used() + 400) << 20
sys.argv[1], sys.stdout = json.dumps(asked), Out
sheet_reader.main()
""", json.dumps(asked)).communicate(timeout=60)
    head, *rows, last = out.splitlines()
    assert (head, rows) == (b'H["a"]', [f"R[{i}]".encode() for i in range(len(rows))]) and len(rows) > 2, err
    assert last[:1] == b"E" and json.loads(last[1:]) == sheets.TOO_BIG


@LINUX
def test_nothing_is_watched_once_a_file_is_read():
    asked = {"kind": "csv", "library": "/", "limits": asdict(sheets.LIMITS)}
    out, err = _program("sheet_reader.main(); print(signal.getitimer(signal.ITIMER_REAL), file=sys.stderr)", json.dumps(asked)).communicate(
        b"a,b\n1,2\n", timeout=60)
    assert out.endswith(b"Znull\n") and err == b"(0.0, 0.0)\n"


def test_a_computer_that_does_not_tell_its_memory_is_not_watched(monkeypatch):
    monkeypatch.setitem(sys.modules, "resource", None)
    watch = sheet_reader.Watch(1)
    watch.start()
    out = io.BytesIO()
    watch.write(out, b"a row")
    watch.stop()
    assert out.getvalue() == b"a row"


def test_a_computer_without_these_limits_still_reads(monkeypatch):
    monkeypatch.setitem(sys.modules, "resource", None)  # Windows
    sheet_reader.limit_self(1, 1)

    class Refusing:  # macOS
        RLIMIT_AS = RLIMIT_CPU = RLIMIT_CORE = 0

        def setrlimit(self, *_):
            raise ValueError("current limit exceeds maximum limit")

    monkeypatch.setitem(sys.modules, "resource", Refusing())
    sheet_reader.limit_self(1, 1)


# ---------- everyone else ----------


def _together(client, calls):
    async def run():
        transport = httpx.ASGITransport(app=client.app)
        async with httpx.AsyncClient(transport=transport, base_url="http://app.example.com", timeout=30) as c:
            return await calls(c)
    return asyncio.run(run())


@pytest.mark.parametrize("url, data", [(INSPECT, {"system": "other"}), (UPLOAD, {"mapping": json.dumps(TWO)}), (UPLOAD, {})],
                         ids=["inspect", "match", "no match"])
def test_forty_slow_files_leave_the_server_answering(client, db_session, manager_headers, limits, monkeypatch, started, url, data):
    limits(seconds=3)  # what an answer would take if the reading held up the server
    monkeypatch.setattr(sheets, "WAIT", 1)

    async def calls(c):
        slow = [asyncio.create_task(c.post(url, headers=manager_headers, files={"file": ("t.xlsx", SLOW)}, data=data)) for _ in range(40)]
        while len(started) < 2:
            await asyncio.sleep(0.05)
        took = []
        for _ in range(5):
            began = time.monotonic()
            assert (await c.get("/api/tickets/import/systems", headers=manager_headers)).status_code == 200
            took.append(time.monotonic() - began)
        assert sum(p.returncode is None for p, _ in started) == 2  # still reading
        return max(took), await asyncio.gather(*slow)

    longest, answers = _together(client, calls)
    assert longest < 2.5
    assert sorted((r.status_code, r.json()["detail"]) for r in answers) == [(400, sheets.TOO_SLOW)] * 2 + [(503, sheets.BUSY)] * 38
    assert len(started) == 2
    assert _nothing_stored(db_session)


def test_how_many_imports_run_at_once_is_a_setting(monkeypatch):
    monkeypatch.delenv("IMPORTS_AT_ONCE", raising=False)
    assert Settings(_env_file=None).imports_at_once == 2
    monkeypatch.setenv("IMPORTS_AT_ONCE", "0")
    with pytest.raises(ValueError):
        Settings(_env_file=None)
    code = "from app import sheets; t = sheets.TURNS; print(t.acquire(blocking=False), t.acquire(blocking=False))"
    got = subprocess.run([sys.executable, "-c", code], env={**os.environ, "IMPORTS_AT_ONCE": "1"}, capture_output=True, text=True,
                         cwd=Path(sheets.__file__).parents[1])
    assert got.stdout.split() == ["True", "False"], got.stderr


def test_the_turn_is_given_back_however_a_read_ends(client, manager_headers, limits, monkeypatch):
    monkeypatch.setattr(sheets, "WAIT", 0)
    for _ in range(3):
        assert _inspect(client, manager_headers, b"MZ", name="t.xlsx").status_code == 400
        assert _inspect(client, manager_headers, _tickets("2026-04-03")).status_code == 200


def _send_and_close(client, headers, started, url, data, blob):
    """The request, from a page that closes once the file is being read."""
    request = httpx.Request("POST", "http://app.example.com" + url, headers=headers, files={"file": ("t.xlsx", blob)}, data=data)
    body = [{"type": "http.request", "body": request.read(), "more_body": False}]
    scope = {"type": "http", "asgi": {"version": "3.0"}, "http_version": "1.1", "method": "POST", "scheme": "http", "path": url,
             "raw_path": url.encode(), "query_string": b"", "root_path": "", "client": ("127.0.0.1", 1), "server": ("app.example.com", 80),
             "headers": [(k.lower(), v) for k, v in request.headers.raw]}

    async def run():
        async def receive():
            if body:
                return body.pop()
            while not started:
                await asyncio.sleep(0.05)
            return {"type": "http.disconnect"}

        async def send(_):
            pass

        await client.app(scope, receive, send)

    asyncio.run(run())


@pytest.mark.parametrize("url, data", [(INSPECT, {"system": "other"}), (UPLOAD, {"mapping": json.dumps(TWO)})])
def test_closing_the_page_ends_the_read(client, db_session, manager_headers, limits, started, url, data):
    limits(seconds=20)
    began = time.monotonic()
    _send_and_close(client, manager_headers, started, url, data, SLOW)
    assert time.monotonic() - began < 6 and len(started) == 1
    assert _nothing_stored(db_session)


def test_without_a_match_a_file_that_arrived_is_stored_though_the_page_closed(client, db_session, manager_headers, started):
    _send_and_close(client, manager_headers, started, UPLOAD, {}, _xlsx([["Number", "Description"], ["INC1", "a"]]))
    assert [r.number for r in db_session.scalars(select(TicketRow))] == ["INC1"]


def test_a_read_left_halfway_leaves_no_process_behind(started):
    with pytest.raises(HTTPException):
        with sheets.read(_xlsx([["a"], *[["b" * 1000]] * 500]), "raw") as found:
            next(found)
            raise HTTPException(422, "a refusal while reading")
    assert started[0][0].returncode is not None
    assert not [t for t in threading.enumerate() if t.name == "sheet reader limit"]
