"""Ticket Analyser: ingest ServiceNow xlsx exports, data sources and gap
acknowledgements, and the Explore API (rows, explain, facets, download).

Rules/reclassify/AI assist live in ticket_rules, reports in ticket_reports,
the insight and narrative in ticket_insight."""

from __future__ import annotations

import io
import threading
from collections import Counter
from collections.abc import Sequence
from dataclasses import dataclass, replace
from datetime import date, datetime, timedelta
from typing import Any, Literal

from fastapi import APIRouter, Depends, Form, HTTPException, Request, UploadFile, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, ConfigDict, Field, TypeAdapter, model_validator
from sqlalchemy import Row, delete, distinct, func, insert, select
from sqlalchemy.orm import Session

from app import clock, pack
from app.access import Level, require_access
from app.ticket_backfill import mark_done, plan
from app.ticket_cache import cached
from app.audit import log_action
from app.db import get_db
from app.envelope import ok
from app.models import SERVICENOW, TicketBatch, TicketGapAck, TicketPerson, TicketRow, User
from app.schemas import TicketRowOut, UtcDateTime
from app.sheets import Room, bad, in_turn
from app.sheets import read as read_sheets
from app.ticket_people import TextCleaner, person_id
from app.ticket_store import (
    DATASETS,
    PRESERVED_SOURCES,
    RESOLUTION_SORT,
    SQL_SORTS,
    TicketFilters,
    accounted_through,
    apply_noise,
    compiled_rules,
    covering_ack,
    explain_payload,
    explore_select,
    find_gaps,
    gap_out,
    parse_day,
    parse_noise,
    resolution_hours,
    scoped_select,
    sorted_rows,
    ticket_filters,
)
from app.ticket_taxonomy import family as topic_family
from app.ticket_taxonomy import norm_group, topic_class
from app.ticket_surveys import save_answers, survey_answer, survey_columns
from app.ticket_import import Matched, match_file, read_blob, remember
from app.tickets import Explanation, classify, explain
from app.upload_keys import Uploader, record_use, upload_actor

router = APIRouter(prefix="/api/tickets", tags=["tickets"])

tickets_view = require_access("tickets", Level.view)
tickets_manage = require_access("tickets", Level.manage)

MAX_PAGE_SIZE = 200
_utc_iso = TypeAdapter(UtcDateTime).dump_python


def _iso(day: date | None) -> str | None:
    return day.isoformat() if day else None


# ---------- ingest ----------

REQUIRED_FIELDS = {"number", "description"}  # minimum to be a usable export
# canonical field -> accepted headers (lower-cased), first present wins;
# interaction exports use different column names than incidents
HEADER_ALIASES: dict[str, tuple[str, ...]] = {
    "number": ("number",),
    "opened": ("opened",),
    "description": ("description", "short description"),
    "caller": ("caller", "opened for"),
    # the later aliases are what an export that a job asks ServiceNow for by field name
    # may label caller_id.department and the instance's own field for the type
    "department": ("department string", "department", "caller.department"),
    "incident_type": ("incident type", "type", *filter(None, [pack.value("INCIDENT_TYPE_FIELD")])),
    "category": ("category",),
    "subcategory": ("subcategory",),
    "state": ("state",),
    "assignment_group": ("assignment group",),
    "assigned_to": ("assigned to",),
    "location": ("location",),
    "priority": ("priority",),
    "resolved_at": ("resolved", "resolved at", "resolved_at"),
    "closed_at": ("closed", "closed at", "closed_at"),
    "resolution_notes": ("resolution notes", "close notes", "close_notes"),
    "close_code": ("resolution code", "close code", "close_code"),
}
TEXT_LIMITS: dict[str, int | None] = {  # column widths of TicketRow
    "number": 40, "caller": 200, "department": 120, "incident_type": 80, "category": 120,
    "subcategory": 120, "description": None, "state": 40, "assignment_group": 120,
    "assigned_to": 200, "location": 80, "priority": 40, "resolution_notes": None, "close_code": 80,
}
DATE_FIELDS = ("opened", "resolved_at", "closed_at")
CARRIED_FIELDS = tuple(f for f in (*TEXT_LIMITS, *DATE_FIELDS) if f != "number")
PEOPLE_FIELDS = ("caller", "assigned_to")
FREE_TEXT = ("description", "resolution_notes")
LABELS = ("team", "kind", "topic", "application")
STORED = (*TEXT_LIMITS, *DATE_FIELDS, *LABELS)  # the columns of a prepared row
CHUNK = 2_000  # rows cleaned, or stored, at a time
LOOKUP_CHUNK = 500  # ticket numbers per query, well under SQLite's bound-parameter limit
DATE_FORMATS = ("%d/%m/%Y %H:%M:%S", "%d/%m/%Y %H:%M", "%Y-%m-%d %H:%M:%S")


@dataclass(frozen=True)
class _Sheet:
    columns: dict[str, int]  # canonical field -> column index
    ignored: tuple[str, ...]  # headers the parser does not read
    is_interaction: bool  # only interaction exports have "Opened for"
    rows: list[tuple]  # none is blank


def _parse_when(value: Any) -> datetime | None:
    if isinstance(value, datetime):
        return value
    if isinstance(value, str):
        for fmt in DATE_FORMATS:
            try:
                return datetime.strptime(value.strip(), fmt)
            except ValueError:
                continue
    return None


def _map_header(header: tuple, rows: list[tuple]) -> _Sheet:
    names = [str(h if h is not None else "").strip() for h in header]
    index: dict[str, int] = {}
    for i, name in enumerate(names):
        index.setdefault(name.lower(), i)
    columns = {
        field: next(index[a] for a in aliases if a in index)
        for field, aliases in HEADER_ALIASES.items()
        if any(a in index for a in aliases)
    }
    used = set(columns.values())
    ignored = tuple(n for i, n in enumerate(names) if n and i not in used)
    return _Sheet(columns, ignored, "opened for" in index, rows)


def _read_export(blob: bytes, stop: threading.Event) -> tuple[list[dict] | None, list[_Sheet]]:
    """The answers of a survey export (app.ticket_surveys), else None and the sheets that hold tickets,
    each with only the columns that are read."""
    answers, found, fits = None, [], Room()
    saw_header, take = False, None
    with read_sheets(blob, "raw", stop) as rows:
        for is_header, row in rows:
            if is_header and answers is not None:
                break
            if is_header:
                saw_header, take = True, None
                survey = survey_columns(row)
                sheet = _map_header(row, [])
                if survey is not None:
                    answers = []
                elif REQUIRED_FIELDS.issubset(sheet.columns):
                    take = list(sheet.columns.values())
                    found.append(replace(sheet, columns={name: i for i, name in enumerate(sheet.columns)}))
            elif answers is not None:
                if answer := survey_answer(survey, row, _parse_when):
                    fits(tuple(answer.values()))
                    answers.append(answer)
            elif take is not None:
                found[-1].rows.append(fits(tuple(_cell(row, i) for i in take)))
    if answers is None and not saw_header:
        raise bad("This spreadsheet is empty. Export your tickets again")
    if answers is None and not found:
        raise bad("This file needs the column Number, and Description or Short description. Export it again with both")
    return answers, found


def _cell(row: tuple, index: int | None) -> Any:
    return row[index] if index is not None and index < len(row) else None


def _field(sheet: _Sheet, row: tuple, name: str) -> Any:
    value = _cell(row, sheet.columns.get(name))
    if name in DATE_FIELDS:
        return _parse_when(value)
    return ("" if value is None else str(value).strip())[:TEXT_LIMITS[name]]


def _row_fields(sheet: _Sheet, row: tuple) -> tuple[dict[str, Any], int]:
    """TicketRow column values for one spreadsheet row + how many dates failed to parse."""
    fields = {name: _field(sheet, row, name) for name in (*TEXT_LIMITS, *DATE_FIELDS)}
    raw = {name: _cell(row, sheet.columns.get(name)) for name in DATE_FIELDS}
    return fields, sum(1 for n, v in raw.items() if fields[n] is None and v is not None and str(v).strip())


def _live_rows(db: Session, system: str, numbers: set[str]) -> dict[str, TicketRow]:
    """The live (latest) row on file for each of these ticket numbers of a system."""
    wanted = sorted(n for n in numbers if n)
    found: dict[str, TicketRow] = {}
    for i in range(0, len(wanted), LOOKUP_CHUNK):
        latest = (
            select(func.max(TicketRow.id))
            .join(TicketBatch, TicketBatch.id == TicketRow.batch_id)
            .where(TicketRow.number.in_(wanted[i : i + LOOKUP_CHUNK]), TicketBatch.system == system)
            .group_by(TicketRow.number)
        )
        rows = db.scalars(select(TicketRow).where(TicketRow.id.in_(latest)))
        found.update((r.number, r) for r in rows)
    return found


def _known_numbers(db: Session, system: str, dataset: str) -> set[str]:
    stmt = (
        select(distinct(TicketRow.number))
        .join(TicketBatch, TicketBatch.id == TicketRow.batch_id)
        .where(TicketBatch.dataset == dataset, TicketBatch.system == system, TicketRow.number != "")
    )
    return set(db.scalars(stmt))


@dataclass(frozen=True)
class _Prepared:
    """A file's tickets as they will be stored."""

    rows: list[tuple]  # STORED's values
    people: frozenset[str]  # the UINs in them
    tally: Counter
    opened: list[date]


def _names(sheets: list[_Sheet]) -> set[str]:
    return {_field(sheet, row, f) for sheet in sheets for f in PEOPLE_FIELDS if f in sheet.columns for row in sheet.rows}


def _prepare(db: Session, system: str, dataset: str, sheets: list[_Sheet]) -> _Prepared:
    """Everything that takes time, before anything is written: while one import writes, SQLite lets
    nobody else save. No name leaves here (app.ticket_people): the whole file's names are gathered
    first, as any ticket's text may hold any of them. The sheets are emptied on the way, so the file
    is never held twice.

    A field a sheet lacks, or leaves empty in every row, keeps each ticket's earlier value, so a
    slimmer export (such as one without Incident Type) blanks nothing."""
    known, compiled = _known_numbers(db, system, dataset), compiled_rules(db)
    cleaner = TextCleaner(_names(sheets), db.scalars(select(TicketPerson.uin)))
    out = _Prepared([], frozenset(), Counter(), [])
    fits, people = Room(), set()

    def prepared(fields: dict[str, Any]) -> tuple:
        names = [fields[f] for f in PEOPLE_FIELDS]
        ticket = {**fields, **{f: person_id(fields[f]) for f in PEOPLE_FIELDS},
                  **{f: cleaner.clean(fields[f], names) for f in FREE_TEXT}}
        c = classify(ticket["description"], ticket["incident_type"], ticket["category"], ticket["subcategory"], compiled)
        people.update(ticket[f] for f in PEOPLE_FIELDS if ticket[f])
        out.tally.update(rows=1, updated=ticket["number"] in known, unclassified=topic_class(c.topic) == "fallback")
        if ticket["opened"]:
            out.opened.append(ticket["opened"].date())
        labels = {"team": norm_group(ticket["assignment_group"]), "kind": c.kind, "topic": c.topic,
                  "application": c.application}
        return tuple((ticket | labels)[name] for name in STORED)

    for sheet in sheets:
        # Limit: an all-empty column also reads as missing, so in a file where no ticket is
        # resolved, a reopened ticket keeps its old Resolved date
        missing = [f for f in CARRIED_FIELDS if not any(_field(sheet, row, f) for row in sheet.rows)]
        while sheet.rows:
            parsed = [_row_fields(sheet, row) for row in sheet.rows[:CHUNK]]
            del sheet.rows[:CHUNK]
            earlier = _live_rows(db, system, {fields["number"] for fields, _ in parsed}) if missing else {}
            for fields, bad_dates in parsed:
                prev = earlier.get(fields["number"])
                kept = {f: getattr(prev, f) for f in missing} if prev else {}
                fits(tuple(kept.values()))
                out.rows.append(prepared({**fields, **kept}))
                out.tally["unparsed"] += bad_dates
    return replace(out, people=frozenset(people))


def _store(db: Session, batch: TicketBatch, ready: _Prepared) -> None:
    for i in range(0, len(ready.rows), CHUNK):
        db.execute(insert(TicketRow), [dict(zip(STORED, row), batch_id=batch.id) for row in ready.rows[i : i + CHUNK]])
    if new := ready.people - set(db.scalars(select(TicketPerson.uin))):
        db.execute(insert(TicketPerson), [{"uin": uin} for uin in sorted(new)])


def _receipt(dataset: str, tally: Counter, opened: list[date], sheets: list[_Sheet]) -> dict:
    found = {name for sheet in sheets for name in sheet.columns}
    return {
        "dataset": dataset,
        "rows": tally["rows"],
        "new": tally["rows"] - tally["updated"],
        "updated": tally["updated"],
        "first_opened": _iso(min(opened, default=None)),
        "last_opened": _iso(max(opened, default=None)),
        "ignored_columns": list(dict.fromkeys(n for s in sheets for n in s.ignored)),
        "unparsed_dates": tally["unparsed"],
        "unclassified": tally["unclassified"],
        "has_resolution": bool(found & {"resolved_at", "closed_at"}),
        "has_priority": "priority" in found,
        "has_notes": "resolution_notes" in found,  # what IT help answers from
    }


_saving = threading.Lock()  # one import at a time: the database takes one writer, and the next would wait on it


@router.post("/upload", status_code=status.HTTP_201_CREATED)
async def upload(
    request: Request,
    file: UploadFile,
    system: str | None = Form(None),
    mapping: str | None = Form(None),
    date_order: str | None = Form(None),
    dataset: str | None = Form(None),
    uploader: Uploader = Depends(upload_actor),
    db: Session = Depends(get_db),
) -> dict:
    """An export from a signed-in user, or from the nightly ServiceNow sync with an upload key
    (app.upload_keys), which is filed under the admin who made the key.

    With a match (app.ticket_import) the file may be any system's; without one, only ServiceNow's."""
    filename = file.filename or ""
    sent = (system, mapping, date_order, dataset)
    if any(value is not None for value in sent):
        def matched(stop: threading.Event) -> dict:
            found = match_file(read_blob(file), filename, *sent, stop)
            with _saving:
                return _save_matched(db, uploader, filename, found)

        return ok(await in_turn(matched, db, request))
    if not filename.lower().endswith(".xlsx"):
        raise bad("Choose an .xlsx export")

    def as_sent(stop: threading.Event) -> dict:
        answers, found = _read_export(read_blob(file), stop)
        with _saving:
            if answers is not None:
                return _save_survey(db, uploader.user, filename, answers)
            kind = "interaction" if any(s.is_interaction for s in found) else "incident"
            return _save_tickets(db, uploader, file.filename, SERVICENOW, kind, found)

    # without the request: as before, a file that has arrived is stored though the page is closed
    return ok(await in_turn(as_sent, db))


def _save_matched(db: Session, uploader: Uploader, filename: str, matched: Matched) -> dict:
    sheet = _Sheet(matched.columns, matched.ignored, matched.dataset == "interaction", matched.rows)
    out = _save_tickets(db, uploader, filename[:255], matched.system, matched.dataset, [sheet])
    remember(db, matched)
    return {**out, "receipt": {**out["receipt"], "skipped_rows": matched.skipped}}


def _save_tickets(
    db: Session, uploader: Uploader, filename: str | None, system: str, dataset: str, sheets: list[_Sheet]
) -> dict:
    user = uploader.user
    ready = _prepare(db, system, dataset, sheets)
    tally, opened = ready.tally, ready.opened
    batch = TicketBatch(filename=filename, uploaded_by_id=user.id, dataset=dataset, system=system, row_count=tally["rows"])
    db.add(batch)
    db.flush()  # from here until the commit nobody else can save
    _store(db, batch, ready)
    receipt = {**_receipt(dataset, tally, opened, sheets),
               "month": mark_done(db, filename or "", dataset, opened)}
    detail = uploader.audit_detail(tally["rows"])
    log_action(db, user.id, "upload_ticket_batch", "ticket_batch", batch.id, detail)
    db.commit()
    out = {
        "id": batch.id,
        "filename": batch.filename,
        "dataset": batch.dataset,
        "row_count": batch.row_count,
        "created_at": _utc_iso(batch.created_at),
        "receipt": receipt,
    }
    if uploader.key is not None:
        # last, best effort: rolling back a busy write would expire the batch read above
        record_use(db, uploader.key)
    return out


def _save_survey(db: Session, user: User, filename: str, answers: list[dict]) -> dict:
    """A survey export: answers saved, the receipt in the shape of a ticket upload's."""
    new, updated = save_answers(db, answers)
    month = mark_done(db, filename, "survey", [a["taken_at"].date() for a in answers if a["taken_at"]])
    log_action(db, user.id, "upload_survey_results", "survey_results", None,
               {"filename": filename, "answers": len(answers)})
    db.commit()
    taken = [a["taken_at"].date() for a in answers if a["taken_at"]]
    receipt = {"dataset": "survey", "rows": len(answers), "new": new, "updated": updated,
               "first_opened": _iso(min(taken, default=None)),
               "last_opened": _iso(max(taken, default=None)), "ignored_columns": [],
               "unparsed_dates": 0, "unclassified": 0, "has_resolution": False,
               "has_priority": False, "has_notes": False, "month": month}
    return {"id": None, "filename": filename, "dataset": "survey", "row_count": len(answers),
            "created_at": None, "receipt": receipt}


@router.get("/backfill")
def backfill(user: User = Depends(tickets_view), db: Session = Depends(get_db)) -> dict:
    """The past months the Send to SVCLand bookmark should export again (app.ticket_backfill)."""
    today = clock.today()
    return ok(cached(("backfill", today), lambda: plan(db, today)))


@router.delete("/batches/{batch_id}")
def delete_batch(
    batch_id: int, user: User = Depends(tickets_manage), db: Session = Depends(get_db)
) -> dict:
    batch = db.get(TicketBatch, batch_id)
    if batch is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Batch not found")
    db.execute(delete(TicketRow).where(TicketRow.batch_id == batch_id))
    log_action(db, user.id, "delete_ticket_batch", "ticket_batch", batch_id)
    db.delete(batch)
    db.commit()
    return ok()


# ---------- data sources and coverage gaps ----------


def _source_dataset(
    db: Session, dataset: str, acks: Sequence[TicketGapAck], last_upload: datetime | None,
) -> dict:
    """A dataset's coverage, independent of the day: `through` is the last accounted day,
    which _dated turns into the day-dependent staleness."""
    live = scoped_select(dataset, None, None).with_only_columns(TicketRow.opened)
    opened = db.scalars(live).all()
    days = sorted({o.date() for o in opened if o})
    first, last = (days[0], days[-1]) if days else (None, None)
    return {
        "dataset": dataset,
        "first": _iso(first),
        "last": _iso(last),
        "rows": len(opened),
        "gaps": [
            gap_out(dataset, lo, hi, covering_ack(acks, dataset, lo, hi))
            for lo, hi in find_gaps(days)
        ],
        # judged on the accounted day, so walk-ups through Friday cover the closed weekend;
        # `last` stays the raw opened day
        "through": accounted_through(dataset, last),
        "last_upload_at": _utc_iso(last_upload) if last_upload else None,
    }


def _dated(dataset: dict, today: date) -> dict:
    """A scanned dataset's staleness as of `today`, with one day's grace (an export pulled
    today never covers today)."""
    out = {k: v for k, v in dataset.items() if k not in ("through", "last_upload_at")}
    through = dataset["through"]
    missing = through is not None and through < today - timedelta(days=1)
    return {
        **out,
        "missing_since": _iso(through + timedelta(days=1)) if missing else None,
        "stale_days": max(0, (today - through).days) if through else None,
        "last_upload_at": dataset["last_upload_at"],
    }


def _live_rows_by_batch(db: Session) -> dict[int, int]:
    live: dict[int, int] = {}
    for dataset in DATASETS:
        stmt = (
            scoped_select(dataset, None, None)
            .with_only_columns(TicketRow.batch_id, func.count())
            .group_by(TicketRow.batch_id)
        )
        live.update({batch_id: n for batch_id, n in db.execute(stmt)})
    return live


def _source_batches(db: Session) -> list[dict]:
    batches = db.scalars(
        select(TicketBatch).order_by(TicketBatch.created_at.desc(), TicketBatch.id.desc())
    ).all()
    spans_stmt = select(
        TicketRow.batch_id, func.min(TicketRow.opened), func.max(TicketRow.opened)
    ).group_by(TicketRow.batch_id)
    spans = {bid: (lo, hi) for bid, lo, hi in db.execute(spans_stmt)}
    live = _live_rows_by_batch(db)
    out = []
    for b in batches:
        lo, hi = spans.get(b.id, (None, None))
        uploader = b.uploaded_by
        out.append({
            "id": b.id,
            "filename": b.filename,
            "dataset": b.dataset,
            "row_count": b.row_count,
            "live_rows": live.get(b.id, 0),
            "first_opened": _iso(lo.date() if lo else None),
            "last_opened": _iso(hi.date() if hi else None),
            "uploaded_by": (
                {"id": uploader.id, "full_name": uploader.full_name} if uploader else None
            ),
            "created_at": _utc_iso(b.created_at),
        })
    return out


@router.get("/sources")
def sources(user: User = Depends(tickets_view), db: Session = Depends(get_db)) -> dict:
    """Per-dataset coverage (live rows, gaps, staleness) and every uploaded file."""
    return ok(_sources(db))


def _sources(db: Session) -> dict:
    """The scan is cached until the ticket data changes, whatever the day;
    only the staleness is worked out per request."""
    scan = cached("sources", lambda: _sources_scan(db), daily=False)
    today = clock.today()
    return {"datasets": [_dated(d, today) for d in scan["datasets"]], "batches": scan["batches"]}


def _sources_scan(db: Session) -> dict:
    acks = db.scalars(select(TicketGapAck)).all()
    latest_upload = select(TicketBatch.dataset, func.max(TicketBatch.created_at)).group_by(
        TicketBatch.dataset
    )
    last_uploads = dict(db.execute(latest_upload).all())
    datasets = [_source_dataset(db, ds, acks, last_uploads.get(ds)) for ds in DATASETS]
    return {"datasets": datasets, "batches": _source_batches(db)}


class GapAckIn(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    dataset: Literal["interaction", "incident"]
    date_from: date
    date_to: date
    reason: str = Field(min_length=1, max_length=200)

    @model_validator(mode="after")
    def ordered(self) -> GapAckIn:
        if self.date_to < self.date_from:
            raise ValueError("date_to must be on or after date_from")
        return self


@router.post("/coverage/acks", status_code=status.HTTP_201_CREATED)
def ack_gap(
    body: GapAckIn, user: User = Depends(tickets_manage), db: Session = Depends(get_db)
) -> dict:
    ack = TicketGapAck(**body.model_dump(), created_by_id=user.id)
    db.add(ack)
    db.flush()
    detail = body.model_dump(mode="json")
    log_action(db, user.id, "ack_ticket_gap", "ticket_gap_ack", ack.id, detail)
    db.commit()
    return ok({"id": ack.id, **detail})


@router.delete("/coverage/acks/{ack_id}")
def unack_gap(
    ack_id: int, user: User = Depends(tickets_manage), db: Session = Depends(get_db)
) -> dict:
    ack = db.get(TicketGapAck, ack_id)
    if ack is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Acknowledgement not found")
    log_action(db, user.id, "unack_ticket_gap", "ticket_gap_ack", ack_id)
    db.delete(ack)
    db.commit()
    return ok()


# ---------- explore: rows, explain, facets, download ----------

# explore_select, resolution_hours and sorted_rows live in ticket_store (shared with the IT
# help chat's stats tools); RESOLUTION_SORT and SQL_SORTS are imported above for _parse_sort.


def _parse_sort(sort: str) -> str:
    if sort != RESOLUTION_SORT and sort not in SQL_SORTS:
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST,
            "sort must be -opened, opened, number, topic or -resolution",
        )
    return sort


def _row_out(row: TicketRow, dataset: str) -> dict:
    return {**TicketRowOut.model_validate(row).model_dump(), "dataset": dataset}


@router.get("/rows")
def list_rows(
    scope: str = "",
    date_from: str = "",
    date_to: str = "",
    q: str = "",
    sort: str = "-opened",
    page: int = 1,
    limit: int = 50,
    noise: str = "show",
    filters: TicketFilters = Depends(ticket_filters),
    user: User = Depends(tickets_view),
    db: Session = Depends(get_db),
) -> dict:
    sort = _parse_sort(sort)
    limit = max(1, min(limit, MAX_PAGE_SIZE))
    page = max(1, page)
    stmt = explore_select(db, scope, date_from, date_to, filters, q, noise)
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = sorted_rows(db, stmt, sort, page, limit)
    return ok(
        [_row_out(row, ds) for row, ds in rows],
        meta={"total": total, "page": page, "limit": limit},
    )


def _explain_out(row: TicketRow, e: Explanation) -> dict:
    """Explain payload; AI/manual labels overlay the trace as their own source.

    Kind keeps the trace's source (the contract has no ai/manual kind source)
    but reports the stored value.
    """
    payload = explain_payload(e)
    if row.label_source not in PRESERVED_SOURCES:
        return payload
    src = row.label_source
    return {
        **payload,
        "kind": {**payload["kind"], "value": row.kind},
        "topic": {"value": row.topic, "source": src, "rule": None},
        "application": {"value": row.application, "source": src, "rule": None},
    }


@router.get("/rows/{row_id}/explain")
def explain_row(
    row_id: int, user: User = Depends(tickets_view), db: Session = Depends(get_db)
) -> dict:
    row = db.get(TicketRow, row_id)
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Ticket not found")
    e = explain(row.description, row.incident_type, row.category, row.subcategory,
                compiled_rules(db))
    return ok(_explain_out(row, e))


# facet key -> TicketRow column; families are derived from the topic in Python
_FACET_COLUMNS = {
    "topics": TicketRow.topic,
    "applications": TicketRow.application,
    "teams": TicketRow.team,
    "departments": TicketRow.department,
    "states": TicketRow.state,
    "priorities": TicketRow.priority,
    "kinds": TicketRow.kind,
}
_FACET_KEYS = ("topics", "families", "applications", "teams", "departments", "states",
               "priorities", "kinds")


def _facet_rows(counts: Counter) -> list[dict]:
    ranked = sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))
    return [{"label": label, "count": n} for label, n in ranked]


@router.get("/facets")
def facets(
    scope: str = "",
    date_from: str = "",
    date_to: str = "",
    noise: str = "show",
    user: User = Depends(tickets_view),
    db: Session = Depends(get_db),
) -> dict:
    """Every non-empty value per filter dimension with its count (untruncated); noise=hide
    leaves out context tickets like /rows and the insight."""
    noise = parse_noise(noise)
    key = ("facets", scope, date_from, date_to, noise)
    return ok(cached(key, lambda: _facets(db, scope, date_from, date_to, noise)))


def _facets(db: Session, scope: str, date_from: str, date_to: str, noise: str = "show") -> dict:
    stmt = scoped_select(scope, parse_day(date_from, "date_from"), parse_day(date_to, "date_to"))
    stmt = apply_noise(stmt, noise, TicketFilters())
    values = db.execute(stmt.with_only_columns(*_FACET_COLUMNS.values())).all()
    counts = {key: Counter() for key in _FACET_KEYS}
    for row in values:
        for key, value in zip(_FACET_COLUMNS, row):
            if value:
                counts[key][value] += 1
        if row[0]:
            counts["families"][topic_family(row[0])] += 1
    return {key: _facet_rows(counts[key]) for key in _FACET_KEYS}


XLSX_HEADER = (
    "Number", "Dataset", "Opened", "Resolved", "Closed", "Hours to resolve", "Priority",
    "Caller", "Department String", "Incident Type", "Category", "Subcategory", "Description",
    "State", "Assignment group", "Team", "Assigned to", "Location", "Family",
    "Enquiries or Issues", "Topic", "Application",
)


def _stamp(value: datetime | None) -> str:
    # the export's own format, so a downloaded file can be uploaded again
    return value.strftime(DATE_FORMATS[0]) if value else ""


def _xlsx_line(r: TicketRow, dataset: str) -> list:
    return [
        r.number, dataset, _stamp(r.opened), _stamp(r.resolved_at), _stamp(r.closed_at),
        resolution_hours(r.opened, r.resolved_at or r.closed_at), r.priority,
        r.caller, r.department, r.incident_type, r.category, r.subcategory, r.description,
        r.state, r.assignment_group, r.team, r.assigned_to, r.location, topic_family(r.topic),
        r.kind, r.topic, r.application,
    ]


def _xlsx_response(rows: Sequence[Row], name: str) -> StreamingResponse:
    import openpyxl
    from openpyxl.cell import WriteOnlyCell

    wb = openpyxl.Workbook(write_only=True)
    ws = wb.create_sheet("Classified")
    ws.append(list(XLSX_HEADER))

    def plain(value: Any) -> Any:
        """Text from a ticket that begins with "=" stays text: a spreadsheet must not run it."""
        if not (isinstance(value, str) and value.startswith("=")):
            return value
        cell = WriteOnlyCell(ws, value)
        cell.data_type = "s"
        return cell

    for row, dataset in rows:
        ws.append([plain(value) for value in _xlsx_line(row, dataset)])
    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return StreamingResponse(
        buf,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{name}"'},
    )


@router.get("/download")
def download(
    scope: str = "",
    date_from: str = "",
    date_to: str = "",
    q: str = "",
    sort: str = "-opened",
    noise: str = "show",
    filters: TicketFilters = Depends(ticket_filters),
    user: User = Depends(tickets_view),
    db: Session = Depends(get_db),
) -> StreamingResponse:
    """The Explore view as xlsx: every filter, the search, the sort and 'Hide alerts'."""
    sort = _parse_sort(sort)
    stmt = explore_select(db, scope, date_from, date_to, filters, q, noise)
    rows = sorted_rows(db, stmt, sort)
    if not rows:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No tickets match these filters. Clear one and try again")
    # scope and dates are validated above, so they are safe in the header
    name = f"tickets_{scope or 'all'}_{date_from or 'start'}_{date_to or 'end'}.xlsx"
    return _xlsx_response(rows, name)
