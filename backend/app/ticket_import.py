"""Ticket exports from any system: proposing a match between a file's columns and a ticket's fields,
checking the match sent back, and remembering it. app.sheets reads the file.

Nothing here is used by an upload without a match (the ServiceNow sync's and bookmark's)."""

from __future__ import annotations

import hashlib
import json
import logging
import threading
from collections import Counter
from collections.abc import Collection, Iterable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from fastapi import HTTPException, UploadFile, status
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app import sheets, ticket_dates
from app.models import ImportMapping
from app.sheet_reader import MAX_HEADER, filled
from app.ticket_presets import FIELDS, PRESETS, match_headers
from app.ticket_store import DATASETS

log = logging.getLogger(__name__)

MAX_BYTES = 30 * 1024 * 1024
MAX_NUMBER = 40  # TicketRow.number
SAMPLE_ROWS, SAMPLE_TEXT = 5, 200
DATE_FIELDS = ("opened", "resolved_at", "closed_at")
REQUIRED = {"number": "the ticket number", "description": "the description"}


@dataclass(frozen=True)
class Table:
    headers: list[str]  # each name once
    rows: Iterator[tuple]  # one cell per header; blank rows left out
    other_sheets: tuple[str, ...] = ()  # with other headers, so not read


@dataclass(frozen=True)
class Matched:
    """A file as its confirmed match reads it, for app.routes.tickets to store."""

    columns: dict[str, int]
    ignored: tuple[str, ...]
    dataset: str
    rows: list[tuple]
    skipped: int  # rows without a ticket number, such as totals and notes
    system: str
    headers: list[str]
    mapping: dict[str, str]
    date_order: str


def _wrong(detail: str) -> HTTPException:
    """The detail may repeat what was sent, which need not be text that can be sent back."""
    return HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, detail.encode("utf-8", "replace").decode())


def read_blob(file: UploadFile) -> bytes:
    blob = file.file.read(MAX_BYTES + 1)
    if len(blob) > MAX_BYTES:
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, "This file is over 30 MB. Export a shorter period and try again")
    return blob


# ---------- reading ----------


@contextmanager
def read_table(blob: bytes, filename: str, stop: threading.Event | None = None) -> Iterator[Table]:
    """The file's table while it is being read: its rows can be gone through once, within the block."""
    kind = Path(filename).suffix.lower()[1:]
    if kind not in ("xlsx", "csv"):
        raise sheets.bad("Choose an .xlsx or .csv export")
    with sheets.read(blob, kind, stop) as found:
        _, (headers, others) = next(found)
        yield Table(headers, (row for _, row in found), tuple(others))


# ---------- the match ----------


def known_system(system: str) -> str:
    if system not in PRESETS:
        raise _wrong(f"Unknown system: {system[:80]}")
    return system


def _no_dates(columns: Iterable[int]) -> dict[int, Counter]:
    return {i: Counter(dict.fromkeys(ticket_dates.KINDS, 0)) for i in columns}


def _count_dates(counts: dict[int, Counter], row: tuple) -> None:
    for i, count in counts.items():
        if row[i] is not None and str(row[i]).strip():
            count[ticket_dates.kind(row[i])] += 1


def _shown(value: Any) -> str:
    return "" if value is None else str(value)[:SAMPLE_TEXT]


def inspect(db: Session, blob: bytes, filename: str, system: str, stop: threading.Event | None = None) -> dict:
    """What a file holds and the match proposed for it. Saves nothing."""
    with read_table(blob, filename, stop) as table:
        counts, sample, rows = _no_dates(range(len(table.headers))), [], 0
        for rows, row in enumerate(table.rows, 1):
            _count_dates(counts, row)
            if rows <= SAMPLE_ROWS:
                sample.append([_shown(v) for v in row])
    dates = {table.headers[i]: dict(c) for i, c in counts.items() if c.total()}
    kept = _remembered(db, system, table.headers)
    matches = _still_valid(kept, table.headers) if kept else match_headers(system, table.headers)
    walk_ups = any(h.lower() == "opened for" for h in table.headers)
    used = {matches[f] for f in DATE_FIELDS if f in matches}
    return {
        "headers": table.headers,
        "matches": matches,
        "sample": sample,
        "rows": rows,
        "dates": dates,
        "date_order": ticket_dates.settle(c for h, c in dates.items() if h in used),
        "dataset": kept.dataset if kept else "interaction" if walk_ups else "incident",
        "remembered": kept is not None,
        "remembered_order": kept.date_order if kept and kept.date_order != "iso" else None,
        "other_sheets": list(table.other_sheets),
    }


def _parse_mapping(text: str | None, headers: list[str]) -> dict[str, str]:
    try:
        found = json.loads(text or "")
    except (ValueError, RecursionError):
        raise _wrong("mapping is not valid JSON")
    if not isinstance(found, dict) or not all(isinstance(v, str) for v in found.values()):
        raise _wrong("mapping must name one column for each field")
    for name, header in found.items():
        if name not in FIELDS:
            raise _wrong(f"Unknown field in the mapping: {name[:80]}")
        if header not in headers:
            raise _wrong(f"This file has no column named {header[:MAX_HEADER]}")
    for name, words in REQUIRED.items():
        if name not in found:
            raise _wrong(f"Choose the column for {words} ({name})")
    return found


def _order(counts: Collection[Counter], sent: str | None) -> str:
    """The order to read the dates in: what every row of the file bears out, else what was answered."""
    settled = ticket_dates.settle(counts)
    if settled == "ambiguous":
        if sent not in ("dmy", "mdy"):
            day, month = (sum(c[k] for c in counts) for k in ("day_first", "month_first"))
            if day and month:
                raise _wrong(f"In this file {day:,} {'date is' if day == 1 else 'dates are'} day first and {month:,} "
                             f"{'is' if month == 1 else 'are'} month first. Choose one (date_order): the others are left empty.")
            raise _wrong("The dates in this file can be read two ways. Choose day first or month first (date_order).")
        return sent
    if settled != "iso" and sent not in (None, settled):
        first = "day first" if settled == "dmy" else "month first"
        raise _wrong(f"The dates in this file are {first} (date_order {settled})")
    return settled


def match_file(
    blob: bytes, filename: str, system: str | None, mapping: str | None, date_order: str | None, dataset: str | None,
    stop: threading.Event | None = None,
) -> Matched:
    """A file and the match confirmed for it, checked against the file: nothing sent is trusted."""
    system = known_system(system or "other")
    if date_order is not None and date_order not in ticket_dates.ORDERS:
        raise _wrong(f"Unknown date_order: {date_order[:80]}")
    if dataset is not None and dataset not in DATASETS:
        raise _wrong(f"Unknown dataset: {dataset[:80]}")
    rows, total, fits = [], 0, sheets.Room()
    with read_table(blob, filename, stop) as table:
        chosen = _parse_mapping(mapping, table.headers)
        names = list(chosen)
        place = [table.headers.index(chosen[n]) for n in names]
        counts = _no_dates(i for n, i in zip(names, place) if n in DATE_FIELDS)
        for total, row in enumerate(table.rows, 1):
            _count_dates(counts, row)
            if _is_ticket(row, place[names.index("number")]):
                rows.append(fits(tuple(row[i] for i in place)))
    if not rows:
        raise _wrong("No row in this file has a ticket number. Check which column holds it")
    order = _order(counts.values(), date_order)
    return Matched(
        columns={name: i for i, name in enumerate(names)},
        ignored=tuple(h for h in table.headers if h not in chosen.values()),
        dataset=dataset or "incident",
        rows=[tuple(ticket_dates.cell(v, order) if n in DATE_FIELDS else v for n, v in zip(names, r)) for r in rows],
        skipped=total - len(rows),
        system=system, headers=table.headers, mapping=chosen, date_order=order,
    )


def _is_ticket(row: tuple, number: int) -> bool:
    """A row with a ticket number and something else; a note under the table fills one cell."""
    text = "" if row[number] is None else str(row[number]).strip()
    if not text or filled(row) < 2:
        return False
    if len(text) > MAX_NUMBER:
        raise _wrong(f"The column for the ticket number holds text longer than {MAX_NUMBER} characters: {text[:MAX_NUMBER]}")
    return True


# ---------- remembering ----------


def _header_hash(headers: list[str]) -> str:
    """The same for the same columns in any order."""
    return hashlib.sha256(json.dumps(sorted(headers)).encode()).hexdigest()


def _remembered(db: Session, system: str, headers: list[str]) -> ImportMapping | None:
    return db.get(ImportMapping, (system, _header_hash(headers)))


def _still_valid(kept: ImportMapping, headers: list[str]) -> dict[str, str]:
    return {f: h for f, h in json.loads(kept.mapping).items() if f in FIELDS and h in headers}


def remember(db: Session, m: Matched) -> None:
    """After the tickets are saved, and best effort: they stay saved if this fails."""
    try:
        db.merge(ImportMapping(system=m.system, header_hash=_header_hash(m.headers), mapping=json.dumps(m.mapping),
                               date_order=m.date_order, dataset=m.dataset))
        db.commit()
    except SQLAlchemyError:
        db.rollback()
        log.warning("the match for %s was not remembered", m.system, exc_info=True)
