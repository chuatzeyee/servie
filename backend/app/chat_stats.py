"""Ticket stats tools for the IT help chat: the tools() specs the model picks from, run_tool
(the one entry point the chat loop calls with the model's JSON arguments) and stats_brief (the
system prompt addendum telling the model today's date and how to use the tools).

Figures come from the same Analyser code the Explore and Trends pages use
(build_insight_with_cut, scoped_select, apply_filters, apply_noise): no second counting rule.
run_tool never raises for bad input; every failure comes back as {"error": "..."}, because the
arguments are JSON the model wrote and may be anything.
"""

from __future__ import annotations

import difflib
import json
import logging
from collections.abc import Callable
from datetime import date, timedelta
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator
from sqlalchemy import distinct, func, select
from sqlalchemy.orm import Session

from app import clock
from app.ai.chat import MAX_TOOL_RESULT
from app.models import TicketRow
from app.org_profile import ticket_words
from app.ticket_cache import cached
from app.ticket_insights import build_insight_with_cut
from app.ticket_periods import WEEKDAYS, add_months, fmt_day, monday
from app.ticket_taxonomy import family as topic_family
from app.ticket_store import (
    DATASETS,
    RESOLUTION_SORT,
    TicketFilters,
    dataset_bounds,
    explore_select,
    resolution_hours,
    sorted_rows,
)

logger = logging.getLogger(__name__)

MAX_RANK_ROWS = 10
DESCRIPTION_CUT = 160

# ---------- tool specs (API-neutral; app.ai.chat turns these into Anthropic/OpenAI tool formats) ----

def _shared_properties() -> dict:
    return {
        "date_from": {"type": "string", "description": "Start date, inclusive, as YYYY-MM-DD."},
        "date_to": {"type": "string", "description": "End date, inclusive, as YYYY-MM-DD."},
        "scope": {
            "type": "string", "enum": ["", "incident", "interaction"], "default": "",
            "description": f"Dataset: '' for both, {ticket_words()['scope']}",
        },
        "topics": {
            "type": "array", "items": {"type": "string"},
            "description": "Keep only these topics (several values allowed). Each must be an "
                            "exact, existing topic label.",
        },
        "applications": {
            "type": "array", "items": {"type": "string"},
            "description": "Keep only these applications (several values allowed). Each must be "
                            "an exact, existing application label.",
        },
        "family": {
            "type": "string",
            "description": "Keep only this topic family (a group of topics). Must be an exact, "
                            "existing family label.",
        },
        "team": {"type": "string", "description": "Keep only this team."},
        "kind": {"type": "string", "enum": ["", "Issue", "Enquiry"], "default": ""},
        "department": {"type": "string", "description": "Keep only this department."},
        "priority": {"type": "string", "description": "Keep only this priority."},
        "open_only": {
            "type": "boolean", "default": False, "description": "Keep only tickets still open.",
        },
        "noise": {
            "type": "string", "enum": ["hide", "show"], "default": "hide",
            "description": "hide (default) leaves out alert/facilities tickets; show keeps them.",
        },
    }


def tools() -> list[dict]:
    shared = _shared_properties()
    return [
        {
            "name": "ticket_summary",
            "description": (
                "Aggregate ticket figures for a date range: totals, the change against a "
                "comparison period, resolution times, and the busiest topics, topic families, "
                "applications and teams. Use this for 'how many', 'what changed' and 'what's "
                "busiest' questions."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    **shared,
                    "compare": {
                        "type": "string", "enum": ["prev", "yoy", "none"], "default": "prev",
                        "description": "What the period is compared against: the previous period, "
                                        "the same period a year ago, or no comparison.",
                    },
                },
                "required": ["date_from", "date_to"],
            },
        },
        {
            "name": "ticket_list",
            "description": (
                "A short list of individual tickets matching a date range and filters, most recent "
                "or slowest to resolve first. Use this when the question is about specific tickets, "
                "not totals. When truncated is true, only rows_shown of the total are listed: say so."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    **shared,
                    "limit": {
                        "type": "integer", "minimum": 1, "maximum": 50, "default": 20,
                        "description": "Rows to return.",
                    },
                    "sort": {
                        "type": "string", "enum": ["-opened", "slowest"], "default": "-opened",
                        "description": "-opened: most recent first. slowest: longest to resolve "
                                        "first, unresolved last.",
                    },
                },
                "required": ["date_from", "date_to"],
            },
        },
    ]


# ---------- argument validation ----------


class _BaseArgs(BaseModel):
    model_config = ConfigDict(extra="forbid")  # a misspelt or unsupported filter is an error

    date_from: date
    date_to: date
    scope: Literal["", "incident", "interaction"] = ""
    topics: tuple[str, ...] = ()
    family: str = ""
    applications: tuple[str, ...] = ()
    team: str = ""
    kind: Literal["", "Issue", "Enquiry"] = ""
    department: str = ""
    priority: str = ""
    open_only: bool = False
    noise: Literal["hide", "show"] = "hide"

    @model_validator(mode="after")
    def _dates_in_order(self) -> "_BaseArgs":
        if self.date_from > self.date_to:
            raise ValueError("date_from must not be after date_to")
        return self


class _SummaryArgs(_BaseArgs):
    compare: Literal["prev", "yoy", "none"] = "prev"


class _ListArgs(_BaseArgs):
    limit: int = Field(20, ge=1, le=50)
    sort: Literal["-opened", "slowest"] = "-opened"


def _error_message(exc: ValidationError) -> str:
    first = exc.errors()[0]
    loc = ".".join(str(part) for part in first["loc"])
    return f"{loc}: {first['msg']}" if loc else first["msg"]


def _known_labels(db: Session, column) -> list[str]:
    return [v for v in db.scalars(select(distinct(column))).all() if v]


def _known_families(db: Session) -> list[str]:
    """Families of the stored topics, as apply_filters expands a family (_family_topics)."""
    return sorted({topic_family(t) for t in _known_labels(db, TicketRow.topic)})


def _label_error(field: str, values: tuple[str, ...], known_of: Callable[[], list[str]]) -> dict | None:
    """None when every value is a real stored label, else the brief's close-matches error."""
    known: list[str] | None = None
    for value in values:
        if known is None:
            known = known_of()
        if value not in known:
            matches = difflib.get_close_matches(value, known, n=3)
            suffix = f" Close matches: {', '.join(matches)}" if matches else ""
            return {"error": f"Unknown {field} '{value}'.{suffix}"}
    return None


def _label_errors(db: Session, args: _BaseArgs) -> dict | None:
    def one(value: str) -> tuple[str, ...]:
        return (value,) if value else ()

    def stored(column) -> Callable[[], list[str]]:
        return lambda: _known_labels(db, column)

    checks = (
        ("topic", args.topics, stored(TicketRow.topic)),
        ("application", args.applications, stored(TicketRow.application)),
        ("family", one(args.family), lambda: _known_families(db)),
        ("team", one(args.team), stored(TicketRow.team)),
        ("department", one(args.department), stored(TicketRow.department)),
        ("priority", one(args.priority), stored(TicketRow.priority)),
    )
    return next((err for field, values, known_of in checks
                 if (err := _label_error(field, values, known_of)) is not None), None)


def _build_filters(args: _BaseArgs) -> TicketFilters:
    return TicketFilters(
        topics=args.topics, family=args.family, applications=args.applications, team=args.team,
        kind=args.kind, department=args.department, priority=args.priority,
        open_only=args.open_only,
    )


# ---------- ticket_summary ----------


def _rank_cut(rows: list[dict]) -> list[dict]:
    return [{"label": r["label"], "count": r["count"], "prev": r["prev"],
              "delta_pct": r["delta_pct"]} for r in rows[:MAX_RANK_ROWS]]


_EMPTY_RESOLUTION = {"count": 0, "median_hours": None, "p90_hours": None, "by_topic": []}


def _data_from(db: Session, scope: str) -> str | None:
    """The first day any ticket in scope was opened: a period before it has no data, not zero
    tickets."""
    bounds = dataset_bounds(db)
    firsts = [bounds[ds][0] for ds in ((scope,) if scope else DATASETS) if bounds[ds][0]]
    return min(firsts).isoformat() if firsts else None


def _summary_cut(data: dict, cut: date | None, data_from: str | None) -> dict:
    """The insight, cut to what the model needs. totals.change and change_pct compare
    totals.compared (the period's tickets through compared_to, set when the data stops inside the
    period) with totals.prev_total (totals.prev_from to prev_to, as many leading days)."""
    period, totals = data["period"], data["totals"]
    resolution = data["resolution"] or _EMPTY_RESOLUTION
    return {
        "period": {
            "label": period["label"], "date_from": period["date_from"],
            "date_to": period["date_to"], "prev_from": period["prev_from"],
            "prev_to": period["prev_to"], "partial": period["partial"],
            "data_from": data_from, "data_through": period["data_through"],
            "cut": cut.isoformat() if cut else None,
        },
        "totals": {
            "total": totals["total"], "issues": totals["issues"], "enquiries": totals["enquiries"],
            "open": totals["open"],
            "prev_total": totals["prev"]["total"] if totals["prev"] else None,
            "prev_from": totals["prev_from"], "prev_to": totals["prev_to"],
            "compared": totals["compared"], "compared_to": totals["compared_to"],
            "change": totals["delta"]["total"], "change_pct": totals["delta_pct"]["total"],
        },
        "resolution": {
            "count": resolution["count"], "median_hours": resolution["median_hours"],
            "p90_hours": resolution["p90_hours"], "by_topic": resolution["by_topic"],
        },
        "topics": _rank_cut(data["topics"]),
        "families": _rank_cut(data["families"]),
        "applications": _rank_cut(data["applications"]),
        "teams": _rank_cut(data["teams"]),
        "findings": [f["text"] for f in data["findings"]],
    }


def _run_summary(db: Session, raw: dict) -> dict:
    try:
        args = _SummaryArgs(**raw)
    except ValidationError as exc:
        return {"error": _error_message(exc)}
    if (err := _label_errors(db, args)) is not None:
        return err
    filters = _build_filters(args)
    key = ("chat-insight", repr(raw))
    data, cut = cached(key, lambda: build_insight_with_cut(
        db, args.scope, args.date_from, args.date_to, args.compare, args.noise, filters))
    return _summary_cut(data, cut, _data_from(db, args.scope))


# ---------- ticket_list ----------


def _row_cut(row: TicketRow) -> dict:
    return {
        "number": row.number,
        "opened": row.opened.date().isoformat() if row.opened else None,
        "topic": row.topic,
        "application": row.application,
        "team": row.team,
        "state": row.state,
        "priority": row.priority,
        "resolution_hours": resolution_hours(row.opened, row.resolved_at or row.closed_at),
        "description": row.description[:DESCRIPTION_CUT],
    }


def _run_list(db: Session, raw: dict) -> dict:
    try:
        args = _ListArgs(**raw)
    except ValidationError as exc:
        return {"error": _error_message(exc)}
    if (err := _label_errors(db, args)) is not None:
        return err
    filters = _build_filters(args)
    stmt = explore_select(
        db, args.scope, args.date_from.isoformat(), args.date_to.isoformat(), filters, "",
        args.noise,
    )
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    sort = RESOLUTION_SORT if args.sort == "slowest" else args.sort
    rows = sorted_rows(db, stmt, sort, page=1, limit=args.limit)
    return _fit_rows(total, [_row_cut(row) for row, _dataset in rows])


def _fit_rows(total: int, rows: list[dict]) -> dict:
    """The list with as many whole rows as fit in MAX_TOOL_RESULT characters of JSON (the chat
    loop would otherwise cut it mid-row); truncated says rows were left out."""
    shown = len(rows)
    while True:
        out = {"total": total, "rows_shown": shown, "truncated": shown < len(rows),
               "rows": rows[:shown]}
        if shown == 0 or len(json.dumps(out)) <= MAX_TOOL_RESULT:
            return out
        shown -= 1


# ---------- entry point ----------

_HANDLERS: dict[str, Callable[[Session, dict], dict]] = {
    "ticket_summary": _run_summary,
    "ticket_list": _run_list,
}


def run_tool(db: Session, name: str, args: dict) -> dict:
    """Run a tool call by name with the model's JSON arguments; never raises, so a bad name, a
    missing or malformed date, date_from after date_to, an unknown topic/application or an
    out-of-range limit all come back as {"error": "..."} instead of an exception."""
    handler = _HANDLERS.get(name)
    if handler is None:
        return {"error": f"Unknown tool '{name}'"}
    try:
        return handler(db, args or {})
    except Exception:
        logger.exception("chat tool %s failed on %r", name, args)
        return {"error": "Something went wrong running that tool."}


# ---------- system prompt addendum ----------


def _date_ranges(today: date) -> str:
    """Server-computed ranges for the usual phrases, so the model does no date arithmetic."""
    week = monday(today)
    month = today.replace(day=1)
    ranges = (
        ("today", today, today),
        ("this week so far", week, today),
        ("last week", week - timedelta(days=7), week - timedelta(days=1)),
        ("this month so far", month, today),
        ("last month", add_months(month, -1), month - timedelta(days=1)),
    )
    return "; ".join(f"{name}: {lo.isoformat()} to {hi.isoformat()}" for name, lo, hi in ranges)


def stats_brief(db: Session, today: date) -> str:
    """Today's date and time zone with the usual date ranges worked out, how far each dataset's data
    goes, how to use the tools, and the rules for figures and general knowledge (appended to the
    chatbot's system prompt for stats users)."""
    bounds = dataset_bounds(db)
    through = ", ".join(
        f"{dataset} through {fmt_day(bounds[dataset][1]) if bounds[dataset][1] else 'no data yet'}"
        for dataset in DATASETS
    )
    return "\n\n".join((
        f"Today is {WEEKDAYS[today.weekday()]} {fmt_day(today)} ({clock.zone_name()}). Weeks run "
        f"Monday to Sunday. Use these date ranges as given: {_date_ranges(today)}.",
        f"Ticket data is up to date: {through}.",
        "Use the ticket_summary tool for totals, trends and the busiest topics, families, "
        "applications and teams over a date range, and ticket_list for a short list of matching "
        "tickets. Narrow either with topics, family, applications, team, kind, department, "
        "priority and open_only; set noise=show to include alert and monitoring tickets (left "
        "out by default).",
        "For service desk figures the tool results are the sources: this replaces the rule to "
        "answer only from the sources below. Every answer with figures states the exact dates "
        "and filters used, so a follow-up can reuse them. Never derive or combine numbers the "
        "tools did not return (such as a median of a subset or a sum of rankings): call the "
        "tool again with the right filters. If a tool returns an error, or the question needs a "
        "field the data lacks, say \"the ticket data doesn't record that\". A period before "
        "period.data_from has no data, which is not the same as zero tickets. When "
        "totals.compared_to is set, the data stops inside the period and the change compares "
        "the period through that day with as many leading days of the comparison.",
        "Facts that are not in the ticket data, such as whether a piece of software is open "
        "source or paid, may come from general knowledge: label them in your answer as "
        "'based on general knowledge, not our records'.",
    ))
