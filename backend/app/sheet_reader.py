"""Reads one spreadsheet. app.sheets runs this file as a program of its own, never as part of the server: a
small hostile file can take any amount of memory or time to read, and here that ends one short process.

The file comes on standard input. What it holds goes out as one line of JSON a row, each after a letter:
H the headers of a table, R a row, E why the file is refused, Z the end. Nothing of the app is imported."""

from __future__ import annotations

import codecs
import csv
import gc
import io
import json
import os
import re
import sys
from collections import Counter
from collections.abc import Callable, Iterable, Iterator
from datetime import date, datetime, time, timedelta
from itertools import chain, islice
from types import SimpleNamespace
from typing import Any

MAX_HEADER = 200
HEADER_ROWS = 10  # a title may stand above the headers
NOT_TEXT = "This is not a text file. Export the tickets as CSV or Excel (.xlsx)."
TOO_BIG = "This file takes too much memory to read. Export a shorter period or fewer columns."
_CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f]")  # what a workbook may not hold

Rows = Iterable[tuple]
Line = tuple[str, Any]


class Refused(Exception):
    """The words are for the person who sent the file."""


def limit_self(memory: int, seconds: int) -> None:
    try:
        import resource
    except ImportError:  # Windows: only app.sheets's own time limit
        return
    # Linux says that the processor time is used up (SIGXCPU) only while the hard limit is not reached
    for what, soft, hard in ((resource.RLIMIT_AS, memory, memory), (resource.RLIMIT_CPU, seconds, seconds + 1),
                             (resource.RLIMIT_CORE, 0, 0)):
        try:
            resource.setrlimit(what, (soft, hard))
        except (ValueError, OSError):  # macOS does not limit memory
            pass


class Watch:
    """Stops a tenth short of the memory limit. At the limit itself Python 3.12 does not always stop: each small object
    is then asked for again and again, and that can take all the processor time allowed. Looks a hundred times a second,
    also after it has stopped something: a library may have swallowed that. A row is written whole or not at all."""

    def __init__(self, limit: int) -> None:
        self.most = limit - limit // 10
        self.on = self.writing = self.due = False

    def start(self) -> None:
        try:
            import resource
            import signal

            self.statm, self.page = open("/proc/self/statm", "rb", buffering=0), resource.getpagesize()
        except (ImportError, OSError):  # only Linux tells; elsewhere the limits alone
            return
        self.on, self.clock = True, lambda seconds: signal.setitimer(signal.ITIMER_REAL, seconds)
        signal.signal(signal.SIGALRM, self._look)
        self._look()

    def _look(self, *_: Any) -> None:
        if not self.on:  # one that was on its way when it was switched off
            return
        try:  # a busy server may let the next one begin before this one ends
            used = int(os.pread(self.statm.fileno(), 64, 0).split()[0]) * self.page
        finally:
            self.clock(0.01)
        if used > self.most:
            if not self.writing:
                raise MemoryError
            self.due = True  # write says so when the row is out

    def write(self, out: Any, line: bytes) -> None:
        self.writing = True
        out.write(line)
        self.writing = False
        if self.due:
            self.due = False
            raise MemoryError

    def stop(self) -> None:
        if self.on:
            self.on = False
            self.clock(0)


def filled(row: Iterable[Any]) -> int:
    return sum(1 for v in row if v is not None and str(v).strip())


def _blank(row: Iterable[Any]) -> bool:
    return not any(v is not None and str(v).strip() for v in row)


# ---------- workbooks ----------


def _worksheets(blob: bytes, limits: Any) -> list:
    import zipfile

    sys.modules["numpy"] = None  # openpyxl loads it when it is there, for nothing used here
    import openpyxl
    from openpyxl.worksheet._read_only import ReadOnlyWorksheet

    ReadOnlyWorksheet._get_size = lambda self: None  # reads a sheet that does not state its size to the end
    file = io.BytesIO(blob)
    if sum(part.file_size for part in zipfile.ZipFile(file).infolist()) > limits.unpacked:
        raise Refused("This workbook is too large when unpacked. Export a shorter period.")
    return openpyxl.load_workbook(file, read_only=True, data_only=True, keep_links=False).worksheets


def _rows(ws: Any) -> Iterator[tuple]:
    """ws.iter_rows(values_only=True), but three times as fast where it matters, in the texts, and only the
    rows: openpyxl also builds the links, rules and validations that follow, which can take minutes. The
    size a sheet states is not asked for, as some exports, ServiceNow's too, state a false one."""
    from openpyxl.utils.cell import coordinate_to_tuple
    from openpyxl.worksheet._reader import DATA_TAG, INLINE_STRING, ROW_TAG, SHEET_MAIN_NS, VALUE_TAG, WorkSheetParser
    from openpyxl.xml.functions import iterparse

    book, texts, columns, text_tag, due = ws.parent, ws._shared_strings, {}, f"{{{SHEET_MAIN_NS}}}t", 1
    with ws._get_source() as source:
        parser = WorkSheetParser(source, texts, data_only=True, epoch=book.epoch, date_formats=book._date_formats,
                                 timedelta_formats=book._timedelta_formats)

        def value(cell: Any, kind: str | None) -> Any:
            if kind == "s":
                at = cell.findtext(VALUE_TAG)
                return texts[int(at)] if at else None
            if kind == "inlineStr" and len(cell) == 1 and cell[0].tag == INLINE_STRING:
                inner = cell[0]
                if len(inner) == 1 and inner[0].tag == text_tag:  # else it is in parts, each with its own font
                    return inner[0].text or ""
            return parser.parse_cell(cell)["value"]

        for _, element in iterparse(source):
            if element.tag == DATA_TAG:
                return
            if element.tag != ROW_TAG:
                continue
            number = element.get("r")
            at = int(float(number)) if number else parser.row_counter + 1
            parser.row_counter, column, cells = at, 0, []
            for cell in element:
                place = cell.get("r")
                if place:
                    letters = place.rstrip("0123456789")
                    column = columns.get(letters) or columns.setdefault(letters, coordinate_to_tuple(place)[1])
                else:
                    column += 1
                cells.append((column, value(cell, cell.get("t"))))
            element.clear()
            while due < at:  # rows left out because they are blank
                yield ()
                due += 1
            if at >= due:
                row = [None] * column
                for column, held in cells:
                    if column <= len(row):
                        row[column - 1] = held
                due = at + 1
                yield tuple(row)


def _scanned(rows: Rows, spent: Counter, limits: Any) -> Iterator[tuple]:
    """Blank rows cost time too. `spent` counts over all sheets."""
    for row in rows:
        spent["scanned"] += 1
        if spent["scanned"] > limits.scanned:
            raise Refused("This file has too many rows. Export a shorter period.")
        yield row


def _one_more(spent: Counter, limits: Any) -> None:
    spent["rows"] += 1
    if spent["rows"] > limits.rows:
        raise Refused(f"This file has more than {limits.rows:,} rows. Export a shorter period.")


def _to_last(row: tuple) -> tuple:
    end = len(row)
    while end and row[end - 1] is None:
        end -= 1
    return row[:end]


def read_raw(blob: bytes, limits: Any) -> Iterator[Line]:
    """Every sheet as it is: its first row, unless that is blank, and each row under it that is not."""
    spent = Counter()
    for ws in _worksheets(blob, limits):
        rows = _scanned(_rows(ws), spent, limits)
        header = _to_last(next(rows, ()))
        if not header:
            continue
        yield "H", header
        for row in map(_to_last, rows):
            if row:
                _one_more(spent, limits)
                yield "R", row


def read_xlsx(blob: bytes, limits: Any) -> Iterator[Line]:
    """The sheets that have the first one's headers, as one table."""
    spent = Counter()
    sheets = []
    for ws in _worksheets(blob, limits):
        split = _split(_scanned(_rows(ws), spent, limits), limits)
        if split:
            sheets.append((ws.title, *split))
    if not sheets:
        raise Refused("This file is empty")
    names = sheets[0][1]
    rows = chain.from_iterable(rows for _, found, rows in sheets if found == names)
    yield from _table(names, rows, spent, limits, [title for title, found, _ in sheets if found != names])


# ---------- tables ----------


def _value(raw: Any, longest: int) -> Any:
    if isinstance(raw, str):
        text = raw[:longest]
        return text if text.isprintable() else _CONTROL.sub("", text)  # the first alone is much faster
    if isinstance(raw, float) and raw.is_integer():
        return int(raw)  # ticket 40123 is not 40123.0
    if isinstance(raw, date) and not isinstance(raw, datetime):
        return datetime(raw.year, raw.month, raw.day)
    return raw


def _numbered(rows: Rows, limits: Any) -> Iterator[tuple[int, tuple]]:
    """Each filled row with its number in the sheet."""
    for at, row in enumerate(rows, 1):
        if len(row) > limits.columns and not _blank(row[limits.columns:]):
            raise Refused(f"This file has more than {limits.columns} columns. Export fewer.")
        if not _blank(row):
            yield at, tuple(_value(v, limits.cell) for v in row[:limits.columns])


def _split(rows: Rows, limits: Any) -> tuple[tuple[str, ...], Iterator[tuple[int, tuple]]] | None:
    """The header row and the rows under it. A title above the headers fills fewer cells."""
    numbered = _numbered(rows, limits)
    top = list(islice(numbered, HEADER_ROWS))
    if not top:
        return None
    widest = max(filled(row) for _, row in top)
    first = next(i for i, (_, row) in enumerate(top) if filled(row) * 2 >= widest)
    names = tuple(" ".join(str("" if v is None else v).split())[:MAX_HEADER] for v in top[first][1])
    return names, chain(top[first + 1:], numbered)


def _table(names: tuple[str, ...], rows: Iterable[tuple[int, tuple]], spent: Counter, limits: Any, others: list[str]) -> Iterator[Line]:
    """Each name once, with its column; of two with one name, the first."""
    index: dict[str, int] = {}
    for i, name in enumerate(names):
        if name:
            index.setdefault(name, i)
    if not index:
        raise Refused("This file is empty")
    yield "H", [list(index), others]
    for _, row in rows:
        out = tuple(row[i] if i < len(row) else None for i in index.values())
        if not _blank(out):
            _one_more(spent, limits)
            yield "R", out


# ---------- text files ----------


def _decode(blob: bytes) -> str:
    wide = blob.startswith((codecs.BOM_UTF16_LE, codecs.BOM_UTF16_BE))
    if not wide and b"\x00" in blob:
        raise Refused(NOT_TEXT)
    try:
        if wide:
            text = blob.decode("utf-16")
        else:
            try:
                text = blob.decode("utf-8-sig")
            except UnicodeDecodeError:
                text = blob.decode("cp1252")
    except UnicodeDecodeError:
        raise Refused("Could not read the letters in this file. Save it as CSV UTF-8.")
    if "\x00" in text:
        raise Refused(NOT_TEXT)
    return text


def _separator(text: str) -> str:
    """The one that gives the most of the first rows the same number of columns, then the most columns."""
    def score(sep: str) -> tuple[int, int]:
        top = islice((r for r in csv.reader(io.StringIO(text, newline=""), delimiter=sep) if r), HEADER_ROWS)
        widths = Counter(len(r) for r in top if len(r) > 1)
        return max(((n, w) for w, n in widths.items()), default=(0, 0))

    return max(",;\t|", key=score)


def read_csv(blob: bytes, limits: Any) -> Iterator[Line]:
    csv.field_size_limit(max(len(blob), 1))  # a long cell is cut, not refused
    text = _decode(blob)
    named = re.match(r"sep=(.)\r?\n", text)  # Excel's own way to say it
    spent = Counter()
    try:
        separator = named[1] if named else _separator(text[:100_000])
        split = _split(_scanned(_csv_rows(text, separator, named.end() if named else 0), spent, limits), limits)
    except (csv.Error, ValueError, TypeError) as exc:  # a separator csv does not take
        raise Refused(f"Could not read this file as CSV: {exc}")
    if split is None:
        raise Refused("This file is empty")
    names, rows = split
    yield from _table(names, _same_width(rows, len(names)), spent, limits, [])


def _csv_rows(text: str, separator: str, start: int) -> Iterator[tuple]:
    file = io.StringIO(text, newline="")
    file.seek(start)  # a copy without the first line would take as much memory again
    reader = csv.reader(file, delimiter=separator, strict=True)
    at = 1
    while True:
        try:
            row = next(reader)
        except StopIteration:
            return
        except csv.Error as exc:  # an unclosed quote would swallow the rest of the file
            raise Refused(f"Could not read row {at} of this file: {exc}. Export it again.")
        at += 1
        yield tuple(row)


def _same_width(rows: Iterable[tuple[int, tuple]], width: int) -> Iterator[tuple[int, tuple]]:
    """A row with more cells than headers has a separator loose in its text: its cells would land in
    the wrong columns."""
    for at, row in rows:
        if not _blank(row[width:]):
            raise Refused(f"Row {at} of this file has more cells than the header row. Export it again, with text in quotes.")
        yield at, row


# ---------- the program ----------

READERS: dict[str, Callable[[bytes, Any], Iterator[Line]]] = {"raw": read_raw, "xlsx": read_xlsx, "csv": read_csv}


def _moment(value: Any) -> dict:
    """The values JSON has no word for; app.sheets turns them back."""
    if isinstance(value, timedelta):
        return {"timedelta": [value.days, value.seconds, value.microseconds]}
    if isinstance(value, (datetime, date, time)):
        return {type(value).__name__: value.isoformat()}
    raise TypeError(type(value).__name__)


def main() -> None:
    asked = json.loads(sys.argv[1])
    limits = SimpleNamespace(**asked["limits"])
    limit_self(limits.memory, limits.processor)
    gc.disable()  # a fifth faster; a row holds no cycles, and the memory is limited
    sys.path.append(asked["library"])
    encode = json.JSONEncoder(ensure_ascii=False, separators=(",", ":"), default=_moment).encode
    out = sys.stdout.buffer

    def send(kind: str, data: Any = None) -> None:
        line = (kind + encode(data) + "\n").encode("utf-8", "surrogatepass")
        if len(line) > limits.row:
            raise Refused("One row of this file holds too much text. Export fewer columns.")
        watch.write(out, line)

    watch = Watch(limits.memory)
    try:
        blob = sys.stdin.buffer.read()
        watch.start()
        for kind, data in READERS[asked["kind"]](blob, limits):
            send(kind, data)
        watch.stop()
        send("Z")
    except Refused as exc:
        watch.stop()
        send("E", str(exc))
    except Exception as exc:  # noqa: BLE001 (openpyxl raises whatever a broken part leads to)
        watch.stop()
        big = isinstance(exc, MemoryError) or "out of memory" in str(exc)  # expat's word for it
        send("E", TOO_BIG if big else f"Could not read this file as {'csv' if asked['kind'] == 'csv' else 'xlsx'}")
    out.flush()


if __name__ == "__main__":
    main()
