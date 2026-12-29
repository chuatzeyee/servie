"""The browser's reader (hosted/reader) gives the lines that backend/app/sheet_reader.py gives, on the same
files, and refuses what that refuses in the same words."""

from __future__ import annotations

import io
import json
import random
import re
import subprocess
import warnings
import zipfile
from datetime import date, datetime, time, timedelta
from types import SimpleNamespace

import openpyxl
import pytest

from app.sheet_reader import READERS, Refused
from app.sheets import LIMITS
from harness.stack import HOSTED

SHEET, STRINGS, STYLES = "xl/worksheets/sheet1.xml", "xl/sharedStrings.xml", "xl/styles.xml"
READER = HOSTED / "reader/tests/lines.ts"


def _shown(value):
    if value is None:
        return None
    if isinstance(value, date):
        return ["t", str(value)]
    if isinstance(value, (bool, str, time, timedelta)):
        return ["boolean" if isinstance(value, bool) else "string", str(value)]
    return ["n", str(value)]


def _theirs(blob: bytes, kind: str, limits: dict) -> list:
    found = []
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            for k, data in READERS[kind](blob, SimpleNamespace(**{**LIMITS.__dict__, **limits})):
                cells, *others = data if k == "H" and kind != "raw" else (data, *([[]] if k == "H" else []))
                found.append([k, [_shown(c) for c in cells], *others])
    except Refused as exc:
        found.append(["E", str(exc)])
    except Exception:  # what the program itself makes of anything else
        found.append(["E", f"Could not read this file as {'csv' if kind == 'csv' else 'xlsx'}"])
    return found


@pytest.fixture(scope="module")
def reader():
    with subprocess.Popen(["node", str(READER)], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, encoding="utf-8") as process:
        yield process
        process.stdin.close()


@pytest.fixture()
def lines(reader, tmp_path):
    def ask(blob: bytes, kind: str, **limits) -> list:
        (tmp_path / "file").write_bytes(blob)
        reader.stdin.write(json.dumps([str(tmp_path / "file"), kind, limits]) + "\n")
        reader.stdin.flush()
        return json.loads(reader.stdout.readline())

    return ask


@pytest.fixture()
def same(lines):
    def check(blob: bytes, *kinds: str, **limits):
        for kind in kinds:
            ours = lines(blob, kind, **limits)
            assert ours == json.loads(json.dumps(_theirs(blob, kind, limits))), kind
        return ours

    return check


def book(*sheets, **options) -> bytes:
    wb = openpyxl.Workbook()
    wb.remove(wb.active)
    if options.get("mac"):
        wb.epoch = openpyxl.utils.datetime.MAC_EPOCH
    for at, rows in enumerate(sheets):
        ws = wb.create_sheet(f"S{at} & <co>")
        for row in rows:
            ws.append(row)
        for place, form in options.get("formats", {}).items():
            ws[place].number_format = form
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


def parts(change: dict, blob: bytes | None = None, packing=zipfile.ZIP_DEFLATED) -> bytes:
    """The workbook with some of its parts changed, each by a function of its text."""
    out = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(blob or book([["Ticket", "Subject"], ["1", "a"]]))) as src, zipfile.ZipFile(out, "w", packing) as dst:
        for name in [*src.namelist(), *(n for n in change if n not in src.namelist())]:
            text = src.read(name).decode() if name in src.namelist() else ""
            dst.writestr(name, change.get(name, str)(text))
    return out.getvalue()


def shared(texts: str, cell: str = '<c r="B2" t="s"><v>0</v></c>') -> bytes:
    main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
    kind = "application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"
    return parts({
        "[Content_Types].xml": lambda t: t.replace("</Types>", f'<Override PartName="/{STRINGS}" ContentType="{kind}"/></Types>'),
        STRINGS: lambda _: f'<sst xmlns="{main}">{texts}</sst>',
        SHEET: lambda t: re.sub(r'<c r="B2".*?</c>', cell, t),
    })


def rows_of(xml: str) -> bytes:
    """A sheet whose rows are this XML."""
    return parts({SHEET: lambda t: re.sub(r"<sheetData>.*</sheetData>", lambda _: f"<sheetData>{xml}</sheetData>", t)})


HEAD = '<row r="1"><c r="A1" t="inlineStr"><is><t>Ticket</t></is></c><c r="B1" t="inlineStr"><is><t>Subject</t></is></c></row>'
VALUES = [None, "", " ", "a", " Ann\u00a0Lee ", "line\r\nline\ttab", "Caf\u00e9 \U0001f600", "=1+1", 0, 7, -3, 40123.0, 12.5, 0.1 + 0.2, 1e16, 1e22, 1.5e-7,
          123456789012345678, True, False, datetime(2026, 12, 3, 8, 15), datetime(2026, 12, 3, 8, 15, 30, 123000),
          date(2026, 12, 3), time(9, 5), time(0, 0), timedelta(days=1, hours=2, seconds=3), timedelta(minutes=5), "x" * 40000, "&amp; <b> ]]>"]


def test_every_kind_of_value(same):
    rows = [["Ticket", "Subject"], *([v, "x"] for v in VALUES)]
    same(book(rows), "raw", "xlsx")
    same(book(rows, mac=True), "raw", "xlsx")


@pytest.mark.parametrize("seed", range(25))
def test_workbooks_of_any_shape(same, seed):
    any_ = random.Random(seed)

    def table():
        width = any_.randint(1, 6)
        head = [any_.choice(["Number", "Opened ", "Short  description", "#", "", None, 5, "Number"]) for _ in range(width)]
        rows = [[any_.choice(VALUES) for _ in range(any_.randint(0, width + 1))] for _ in range(any_.randint(0, 15))]
        return [*([[any_.choice(["Tickets of 2026", None])]] if any_.random() < 0.3 else []), head, *rows]

    first = table()
    sheets = [first, *(any_.choice([first, table(), []]) for _ in range(any_.randint(0, 3)))]
    same(book(*sheets, mac=any_.random() < 0.3), "raw", "xlsx")


@pytest.mark.parametrize("form", ["yyyy-mm-dd", "[h]:mm:ss", "[Red]0.00", '"day" 0', "d\\d", "0.00", "mm:ss", "[$-409]d mmm yyyy", "General;d", "\\h0", "@", "[mm]"])
def test_a_number_is_a_date_where_its_format_says_so(same, form):
    serials = (0, 0.25, 0.999999999, 1, 59, 60, 61, 46000, 46000.123456, -1, -0.5, 3000000, 1e300)
    rows = [["Ticket", "When"], *(["1", n] for n in serials)]
    same(book(rows, formats={f"B{at}": form for at in range(2, len(rows) + 1)}), "raw", "xlsx")


@pytest.mark.parametrize("texts", [
    "<si><t>VPN</t></si>", "<si><t/></si>", '<si><t xml:space="preserve"> a </t></si>', "<si/>",
    "<si><r><t>a</t></r><r><rPr><b/></rPr><t> b</t></r></si>", "<si><t>a</t><rPh sb=\"0\" eb=\"1\"><t>aid</t></rPh></si>",
    "<si><t>_x005F_x000D_</t></si>", "<si><t>&lt;&#65;&#x1F600;&amp;</t></si>", "<si><t><![CDATA[<raw> &amp;]]></t></si>", "<si><t>a<!-- no -->b</t></si>",
    "<si><t>&nbsp;</t></si>", "<si><t>&#1;</t></si>", "<si><t>a</si>", "", "<si><t>a\r\nb\rc</t></si>",
])
def test_shared_texts(same, texts):
    same(shared(texts), "raw", "xlsx")


@pytest.mark.parametrize("cell", [
    '<c r="B2" t="s"><v>5</v></c>', '<c r="B2" t="s"><v></v></c>', '<c r="B2"/>', '<c r="B2"><v>1_0</v></c>', '<c r="B2"><v>x</v></c>',
    '<c r="B2" t="e"><v>#N/A</v></c>', '<c r="B2" t="b"><v>1</v></c>', '<c r="B2" t="str"><f>A1&amp;"x"</f><v>made</v></c>',
    '<c r="B2" t="d"><v>2026-12-03T08:15:00</v></c>', '<c r="B2" t="d"><v>2026-12-03</v></c>', '<c r="B2" t="d"><v>08:15:00.5</v></c>',
    '<c r="B2" t="d"><v>2026-02-30</v></c>', "<c><v>5</v></c>", "<c t='n'><v>5.0</v></c>", '<c r="D2"><v>5</v></c><c r="C2"><v>6</v></c>',
    '<c r="AB2"><v>5</v></c>', '<c r="2"><v>5</v></c>', '<c r="B2" x="a>b"><v>5</v></c>', '<c r="B2"><f>1+1</f></c>', "<c r='B2' x='\"'><v>1E3</v></c>",
    '<c r="B2" t="inlineStr"><is><r><t>a</t></r><r><t>b</t></r></is></c>', '<c r="B2" t="inlineStr"/>', '<c r="B2" t="inlineStr"><is><t/></is></c>',
])
def test_cells_as_other_programs_write_them(same, cell):
    same(shared("<si><t>one</t></si>", cell), "raw", "xlsx")


@pytest.mark.parametrize("rows", [
    HEAD, HEAD + "<row><c><v>1</v></c></row>", HEAD + '<row r="5"><c r="A5"><v>1</v></c></row><row r="3"><c r="A3"><v>2</v></c></row>', "",
    HEAD + '<row r="2"/><row r="3"><c r="B3"><v>1</v></c></row>', '<row r="3"><c r="A3"><v>1</v></c></row>', HEAD + '<row r="2.0"><c r="A2"><v>1</v></c></row>',
    HEAD + "<row", HEAD + "<row></c></row>", HEAD + '<row r="x"><c><v>1</v></c></row>',
])
def test_rows_as_other_programs_write_them(same, rows):
    same(rows_of(rows), "raw", "xlsx")


def test_parts_that_are_missing_moved_or_damaged(same, lines):
    plain = book([["Ticket", "Subject"], ["1", "a"]], [["Notes"], ["x"]])
    assert same(plain, "xlsx")[0][2] == ["S1 & <co>"]
    same(parts({}, plain, zipfile.ZIP_STORED), "raw", "xlsx")
    same(b"bytes before the zip" + plain, "raw", "xlsx")
    same(plain + b"after", "raw")
    for size in (0, 10, 21, len(plain) // 2, len(plain) - 30):
        same(plain[:size], "raw", "xlsx")
    for name in ("[Content_Types].xml", "xl/workbook.xml", "xl/_rels/workbook.xml.rels"):
        same(parts({name: lambda _: "<broken"}, plain), "raw", "xlsx")
    same(parts({"xl/_rels/workbook.xml.rels": lambda t: t.replace('"/xl/worksheets/', '"worksheets/')}, plain), "raw", "xlsx")
    same(parts({SHEET: lambda t: t.replace("</sheetData>", "</sheetData><dataValidations><broken>")}, plain), "raw", "xlsx")
    same(parts({SHEET: lambda t: re.sub(r"<(/?)(\w)", r"<\1x:\2", t).replace("xmlns=", "xmlns:x=")}, plain), "raw", "xlsx")
    same(parts({SHEET: lambda t: t.replace("Ticket", "\x01")}, plain), "raw", "xlsx")
    damaged = bytearray(parts({}, plain, zipfile.ZIP_STORED))
    damaged[bytes(damaged).index(b"Ticket")] ^= 1
    ours = lines(bytes(damaged), "raw")  # it says so at the end of the part, Python after its first piece
    assert ours[-1] == _theirs(bytes(damaged), "raw", {})[-1] == ["E", "Could not read this file as xlsx"]


@pytest.mark.parametrize("entity", ['<!ENTITY a "ha"><!ENTITY b "&a;&a;">', '<!ENTITY b SYSTEM "file:///etc/passwd">'])
def test_no_entity_is_expanded_or_fetched(lines, entity):
    blob = parts({SHEET: lambda t: t.replace("<worksheet", f"<!DOCTYPE x [{entity}]><worksheet", 1).replace("<t>a</t>", "<t>&b;</t>")})
    assert lines(blob, "xlsx")[-1] == ["E", "Could not read this file as xlsx"]


def test_the_limits(same):
    head, one = ["Ticket", "Subject"], ["1", "abcdefgh"]
    three = book(*[[head, one, one, one]] * 3)
    for limits in ({"scanned": 12, "rows": 9}, {"scanned": 11}, {"rows": 8}, {"columns": 1}, {"cell": 5}, {"unpacked": 1000}):
        same(three, "raw", "xlsx", **limits)
        same(b"Ticket,Subject\n1,abcdefgh\n2,b\n" * 4, "csv", **limits)
    same(parts({SHEET: lambda t: t.replace('r="2"', 'r="999999999"').replace('"A2"', '"A999999999"')}), "raw", "xlsx", scanned=1000)


@pytest.mark.parametrize("blob", [
    b"\xef\xbb\xbfTicket,Subject\r\n1,Caf\xc3\xa9\r\n", "\ufeffTicket\tSubject\n1\tCaf\u00e9\n".encode("utf-16-le"),
    "\ufeffTicket\tSubject\n1\tCaf\u00e9\n".encode("utf-16-be"), b"Ticket;Subject\n1;Caf\xe9 \x80\n", b"sep=;\r\nTicket;Subject\r\n1;Caf\xe9\r\n",
    b"sep=^\nTicket^Subject\n1^a", b"sep=]\nTicket]Subject\n1]a", b"sep=-\nTicket-Subject\n1-a", b"Ticket|Subject\n1|a\n", b'Ticket,Subject\n1,"a ""b"" c"\n2,d"e"f\n',
    b'Ticket,Subject\r\n1,"line one\r\nline two"\r\n\r\n2,next\r\n', b"Ticket,Subject\r1,a\r2,b", b"Ticket;Subject\n1;Mail, calendar, phone\n2;Printer\n",
    b"Ticket,Subject\n1,a\x00b\n", b"MZ\x90\x00\x03\x00", b"Ticket,Subject\n1,\x81\n", b"", b"\n\n", b"\xef\xbb\xbf", b'Ticket,Subject\n1,"never closed\n2,b\n',
    b'Ticket,Subject\n1,"a"b\n', b"Ticket,Subject\n1,a,b\n", b"Ticket,Subject\n1,a,,\n", b"Ticket,,Subject,Ticket\n1,x,a,9\n", b"Tickets of 2026\n\nTicket,Subject,State\n1,a,b\n",
    b"Ticket,Subject\n1," + b"x" * 140_000 + b"\n", b"Ticket,Subject\n1\n,\n , \n2,\x01b\x1f\n", b"Ticket\n1\n", b",\n1,2\n", b"\xff\xfeT", b"Ticket , Sub  ject\n1,2",
])
def test_text_files(same, blob):
    same(blob, "csv")


@pytest.mark.parametrize("seed", range(30))
def test_text_files_of_any_shape(same, seed):
    any_ = random.Random(seed)
    pieces = ["a", "1", ",", ",", ";", "\t", '"', '""', "\n", "\n", "\r\n", "\r", " ", "\u00e9", '"x,y"', "|"]
    for _ in range(40):
        same("".join(any_.choice(pieces) for _ in range(any_.randint(1, 40))).encode(), "csv")
