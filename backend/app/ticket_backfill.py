"""Which past months the Send to SVCLand bookmark should export again, in full.

The bookmark's everyday export only holds tickets changed since the last upload, so tickets
uploaded before it fetched resolve and close times, and days no export ever covered, stay as
they are. Each click therefore also re-exports a few whole months (by opened day; surveys by
answered day), newest first, until every month since the first ticket is done. A month is
done once its export is uploaded; one whose tickets already all have their times and no
coverage gap is never asked for.
"""

from __future__ import annotations

import re
from collections import defaultdict
from collections.abc import Sequence
from datetime import date, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import TicketBackfill, TicketRow, utcnow
from app.ticket_store import DATASETS, dataset_bounds, find_gaps, scoped_select

MAX_JOBS = 24  # ticket months per click: each is one ServiceNow export (~20 s), well under its row cap
MAX_SURVEY_JOBS = 60  # survey months per click: few answers each, so every one fits in a click
TABLES = {"incident": "incident", "interaction": "interaction", "survey": "asmt_metric_result"}
DONE_STATES = ("closed", "resolved")  # state prefixes that should carry a resolve/close time
FILE_NAME = re.compile(r"^servicenow-(incident|interaction|survey)-month-(\d{4}-\d{2})\.xlsx$")


def month_of(d: date) -> str:
    return d.strftime("%Y-%m")


def _next_month(month: str) -> str:
    y, m = map(int, month.split("-"))
    return f"{y + m // 12}-{m % 12 + 1:02d}"


def months_between(first: date, last: date) -> list[str]:
    """Every YYYY-MM from first's month to last's, oldest first."""
    out, month, end = [], month_of(first), month_of(last)
    while month <= end:
        out.append(month)
        month = _next_month(month)
    return out


def _wall(dt: datetime) -> datetime:
    return dt.replace(tzinfo=None)


def _complete_months(db: Session, dataset: str) -> set[str]:
    """Months whose finished tickets all carry a resolve or close time and that no coverage
    gap touches: nothing to fetch again."""
    stmt = scoped_select(dataset, None, None).with_only_columns(
        TicketRow.opened, TicketRow.state, TicketRow.resolved_at, TicketRow.closed_at)
    untimed: dict[str, int] = defaultdict(int)
    days: set[date] = set()
    for opened, state, resolved, closed in db.execute(stmt.where(TicketRow.opened.is_not(None))):
        day = _wall(opened).date()
        days.add(day)
        finished = state.lower().startswith(DONE_STATES)
        untimed[month_of(day)] += finished and not (resolved or closed)
    gapped = {m for lo, hi in find_gaps(sorted(days)) for m in months_between(lo, hi)}
    return {m for m, n in untimed.items() if n == 0} - gapped


def plan(db: Session, today: date) -> dict:
    """{dataset, table, month, from, to (exclusive)} jobs, newest month first: the survey months
    (small and quick, so up to MAX_SURVEY_JOBS) before up to MAX_JOBS ticket months; and how many
    months are left in all (these included)."""
    starts = [lo for lo, _ in dataset_bounds(db).values() if lo]
    if not starts:
        return {"jobs": [], "left": 0}
    # ticket months end last month (this month's tickets come with every everyday export);
    # survey months include this one, as the everyday export only began with the first click
    months = months_between(min(starts), today)
    done = {(ds, m) for ds, m in db.execute(select(TicketBackfill.dataset, TicketBackfill.month))}
    complete = {ds: _complete_months(db, ds) for ds in DATASETS}
    this_month = month_of(today)
    wanted = [
        (month, ds) for month in reversed(months) for ds in TABLES
        if (ds, month) not in done and month not in complete.get(ds, set())
        and (ds == "survey" or month != this_month)
    ]
    surveys = [w for w in wanted if w[1] == "survey"][:MAX_SURVEY_JOBS]
    tickets = [w for w in wanted if w[1] != "survey"][:MAX_JOBS]
    jobs = [
        {"dataset": ds, "table": TABLES[ds], "month": month,
         "from": f"{month}-01", "to": f"{_next_month(month)}-01"}
        for month, ds in surveys + tickets
    ]
    return {"jobs": jobs, "left": len(wanted)}


def mark_done(db: Session, filename: str, dataset: str, days: Sequence[date]) -> str | None:
    """Record a whole-month export by its file name, but only when the content agrees with the
    name (the same dataset, every row in that month), so a renamed or mislabelled file never
    closes a month for good. The month, or None. The caller commits."""
    found = FILE_NAME.match(filename or "")
    if not found or found.group(1) != dataset:
        return None
    month = found.group(2)
    if any(month_of(d) != month for d in days):
        return None
    row = db.get(TicketBackfill, (dataset, month)) or TicketBackfill(dataset=dataset, month=month)
    row.rows, row.done_at = len(days), utcnow()
    db.add(row)
    return month
