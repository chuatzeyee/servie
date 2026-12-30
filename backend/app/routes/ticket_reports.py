"""Ticket Analyser push-out reports: the report model (`GET /report`) and the two
renderings built from it — the mobile summary PNG and the weekly email.

All three read one model so they always show the same totals and top topics.
"""

from __future__ import annotations

import io
from collections import Counter
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from app import pack
from app.access import Level, require_access
from app.ticket_cache import cached
from app.db import get_db
from app.envelope import ok
from app.mobile_png import render_report
from app.models import TicketRow, User
from app.org_profile import get_profile, picture_name, ticket_words
from app.ticket_periods import comparison, delta_pct, period_label
from app.ticket_store import DATASETS, dataset_bounds, parse_day, scoped_select
from app.weekly_email import build_weekly_email, email_subject, is_context, is_demand, ranked

router = APIRouter(prefix="/api/tickets", tags=["tickets"])

tickets_view = require_access("tickets", Level.view)

UNASSIGNED = "Unassigned"
TOP_TOPICS = 6


# ---- model ----

def team_of(row: TicketRow) -> str:
    return row.team or UNASSIGNED


def _facets(counts: Counter[str]) -> list[dict]:
    return [{"label": label, "count": n} for label, n in ranked(counts)]


def _context_label(topic: str) -> str:
    alert = topic == pack.value("CONTEXT_TOPICS")["alerts"]
    return ticket_words()["alerts_context" if alert else "facilities_context"]


def _rows(db: Session, a: date, b: date, teams: frozenset[str]) -> list[tuple[TicketRow, str]]:
    found = db.execute(scoped_select("", a, b)).all()
    return [(row, ds) for row, ds in found if not teams or team_of(row) in teams]


def _dataset_section(dataset: str, rows: Sequence[TicketRow], prev: int) -> dict:
    """Top demand topics with their teams; alerts/facilities as context; the rest summed,
    so total == shown topics + more_tickets + context."""
    top = ranked(Counter(r.topic for r in rows if is_demand(r.topic)))[:TOP_TOPICS]
    shown = {topic for topic, _ in top}
    rest = Counter(r.topic for r in rows if r.topic not in shown and not is_context(r.topic))
    return {
        "dataset": dataset,
        "label": get_profile().dataset_labels[dataset],
        "total": len(rows),
        "prev": prev,
        "delta_pct": delta_pct(len(rows), prev),
        "topics": [
            {"label": topic, "count": n,
             "teams": _facets(Counter(team_of(r) for r in rows if r.topic == topic))}
            for topic, n in top
        ],
        "context": _facets(Counter(_context_label(r.topic) for r in rows if is_context(r.topic))),
        "more_topics": len(rest),
        "more_tickets": sum(rest.values()),
    }


def build_report(
    db: Session, date_from: date, date_to: date, teams: Sequence[str], label: str = ""
) -> dict:
    """The `Report` contract for a closed period, filtered to `teams` ([] = all teams).
    Totals count every ticket, alerts and facilities included."""
    wanted = frozenset(teams)
    prev_from, prev_to = comparison((date_from, date_to), "prev")
    current = _rows(db, date_from, date_to, wanted)
    prev_counts = Counter(ds for _, ds in _rows(db, prev_from, prev_to, wanted))
    by_dataset = {ds: [row for row, d in current if d == ds] for ds in DATASETS}
    walkins, incidents = by_dataset["interaction"], by_dataset["incident"]
    prev_total = sum(prev_counts.values())
    return {
        "period": {
            "date_from": date_from.isoformat(), "date_to": date_to.isoformat(),
            "label": label or period_label(date_from, date_to),
            "prev_from": prev_from.isoformat(), "prev_to": prev_to.isoformat(),
        },
        "total": len(current),
        "prev_total": prev_total,
        "delta_pct": delta_pct(len(current), prev_total),
        "datasets": [
            _dataset_section(ds, by_dataset[ds], prev_counts[ds])
            for ds in DATASETS if by_dataset[ds] or prev_counts[ds]
        ],
        "teams": _facets(Counter(team_of(row) for row, _ in current)),
        "email": {
            "subject": email_subject(date_from, date_to, get_profile()),
            "body": build_weekly_email(walkins, incidents, get_profile()) if current else "",
        },
    }


# ---- routes ----

@dataclass(frozen=True)
class ReportQuery:
    date_from: date
    date_to: date
    teams: tuple[str, ...]
    label: str  # '' = derived from the dates; set for open-ended queries


def _open_ended(db: Session, a: date | None, b: date | None) -> tuple[date, date, str]:
    """Resolve a missing bound to the data bounds of every dataset."""
    bounds = [lohi for lohi in dataset_bounds(db).values() if lohi[0]]
    if not bounds:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No tickets yet. Import an export from your ticket system first")
    lo = min(first for first, _ in bounds)
    hi = max(last for _, last in bounds)
    label = period_label(a, b)  # 'All time' | 'Until …' | 'From …'
    if a is None and b is None:
        return lo, hi, label
    if a is None:
        return min(lo, b), b, label
    return a, max(hi, a), label


def report_query(
    date_from: str = "",
    date_to: str = "",
    teams: str = "",
    user: User = Depends(tickets_view),  # authorise before touching data
    db: Session = Depends(get_db),
) -> ReportQuery:
    a, b = parse_day(date_from, "date_from"), parse_day(date_to, "date_to")
    wanted = tuple(t.strip() for t in teams.split(",") if t.strip())
    if a and b:
        if a > b:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "date_from must not be after date_to")
        return ReportQuery(a, b, wanted, "")
    lo, hi, label = _open_ended(db, a, b)
    return ReportQuery(lo, hi, wanted, label)


def _report(db: Session, q: ReportQuery) -> dict:
    return cached(("report", repr(q), repr(get_profile())), lambda: build_report(db, q.date_from, q.date_to, q.teams, q.label))


def _nonempty_report(db: Session, q: ReportQuery) -> dict:
    rep = _report(db, q)
    if not rep["total"]:
        raise HTTPException(status.HTTP_404_NOT_FOUND,
                            "No tickets in this period for the selected teams. Choose another period or more teams")
    return rep


@router.get("/report")
def report(q: ReportQuery = Depends(report_query), db: Session = Depends(get_db)) -> dict:
    return ok(_report(db, q))


@router.get("/mobile-summary")
def mobile_summary(
    q: ReportQuery = Depends(report_query), db: Session = Depends(get_db)
) -> StreamingResponse:
    rep = _nonempty_report(db, q)
    name = f"{picture_name()}_{q.date_from.isoformat()}_{q.date_to.isoformat()}.png"
    return StreamingResponse(
        io.BytesIO(render_report(rep, q.teams)),
        media_type="image/png",
        headers={"Content-Disposition": f'attachment; filename="{name}"'},
    )


@router.get("/weekly-email")
def weekly_email(q: ReportQuery = Depends(report_query), db: Session = Depends(get_db)) -> dict:
    return ok(_nonempty_report(db, q)["email"])
