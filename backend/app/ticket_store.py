"""Ticket data access shared by the Ticket Analyser routes and the IT help chat's stats tools.

One place for: dataset scope validation, the latest-row-per-number dedup with
date bounds, Explore filters (and the explore query itself: /rows, /download
and chat_stats read through it), loading the enabled rules, and
(re)classifying stored rows. All SQL is portable (SQLite + PostgreSQL);
anything taxonomy-shaped (families, teams) is resolved in Python.
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy import ColumnElement, Row, Select, and_, distinct, func, not_, or_, select, update
from sqlalchemy.orm import Session

from app.models import TicketBatch, TicketGapAck, TicketRow, TicketRule
from app.ticket_taxonomy import CONTEXT_FAMILY, hidden_topics, norm_group
from app.ticket_taxonomy import family as topic_family
from app.tickets import Compiled, Explanation, Rule, _compile, classify

SCOPES = ("", "interaction", "incident")  # "" = every dataset
NOISES = ("hide", "show")  # hide = leave out context tickets (monitoring alerts, facilities)
DATASETS = ("interaction", "incident")
CLOSED_STATES = ("closed", "resolved", "cancel")  # state prefixes that are not open work
PRESERVED_SOURCES = ("ai", "manual")  # labels Re-classify and seed-sync never touch
MAX_MOVES = 10
GAP_DAYS = 7  # > 1 week without a ticket = a missing export, not a quiet week
WEEKEND_CLOSED = frozenset({"interaction"})  # a walk-up counter that closes at weekends
FRIDAY, SUNDAY = 4, 6


@dataclass(frozen=True)
class TicketFilters:
    topic: str = ""
    family: str = ""
    application: str = ""
    team: str = ""
    kind: str = ""
    department: str = ""
    state: str = ""
    priority: str = ""
    topics: tuple[str, ...] = ()  # several-value topic filter, shared with the IT help chat
    applications: tuple[str, ...] = ()  # several-value application filter, same use
    open_only: bool = False  # keep only tickets open_clause() counts as open


def ticket_filters(
    topic: str = "",
    family: str = "",
    application: str = "",
    team: str = "",
    kind: str = "",
    department: str = "",
    state: str = "",
    priority: str = "",
) -> TicketFilters:
    """FastAPI dependency: the Explore filter query params."""
    return TicketFilters(
        topic=topic, family=family, application=application, team=team,
        kind=kind, department=department, state=state, priority=priority,
    )


def parse_scope(scope: str) -> str:
    if scope not in SCOPES:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "scope must be interaction or incident")
    return scope


def parse_noise(noise: str) -> str:
    if noise not in NOISES:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "noise must be hide or show")
    return noise


def hides_context(noise: str, f: TicketFilters) -> bool:
    """noise=hide leaves out context tickets, unless the filter asks for them by name."""
    asked = (f.topic in hidden_topics() or f.family == CONTEXT_FAMILY
             or any(t in hidden_topics() for t in f.topics))
    return noise == "hide" and not asked


def open_clause() -> ColumnElement[bool]:
    """SQL form of ticket_insights._is_open: state is set and isn't one of CLOSED_STATES'
    prefixes."""
    state = func.lower(TicketRow.state)
    return and_(TicketRow.state != "", *(not_(state.like(f"{p}%")) for p in CLOSED_STATES))


def apply_noise(stmt: Select, noise: str, f: TicketFilters) -> Select:
    """The one 'Hide alerts' rule for /rows, /facets and /download (the insight applies
    the same rule in Python): a context ticket is one whose topic is a context or excluded topic."""
    if hides_context(noise, f):
        stmt = stmt.where(TicketRow.topic.not_in(sorted(hidden_topics())))
    return stmt


def parse_day(value: str, field: str) -> date | None:
    """'' → None; 'YYYY-MM-DD' → date; anything else → 400."""
    if not value:
        return None
    try:
        return date.fromisoformat(value)
    except ValueError:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, f"{field} must be YYYY-MM-DD")


def within_dates(stmt: Select, date_from: date | None, date_to: date | None) -> Select:
    """Inclusive local-day bounds on opened: opened >= from, opened < to + 1 day."""
    if date_from:
        stmt = stmt.where(TicketRow.opened >= datetime.combine(date_from, datetime.min.time()))
    if date_to:
        end = datetime.combine(date_to + timedelta(days=1), datetime.min.time())
        stmt = stmt.where(TicketRow.opened < end)
    return stmt


def scoped_select(
    scope: str, date_from: date | None, date_to: date | None
) -> Select[tuple[TicketRow, str]]:
    """(row, dataset) for every live ticket: re-uploaded exports overlap, so
    only the latest row (max id) per ticket (its system and number) counts."""
    scope = parse_scope(scope)
    latest = (
        select(func.max(TicketRow.id))
        .join(TicketBatch, TicketBatch.id == TicketRow.batch_id)
        .where(TicketRow.number != "")
        .group_by(TicketRow.number, TicketBatch.system)
        .correlate(None)
    )
    stmt = select(TicketRow, TicketBatch.dataset).join(
        TicketBatch, TicketBatch.id == TicketRow.batch_id
    )
    if scope:
        latest = latest.where(TicketBatch.dataset == scope)
        stmt = stmt.where(TicketBatch.dataset == scope)
    stmt = stmt.where((TicketRow.number == "") | TicketRow.id.in_(latest))
    return within_dates(stmt, date_from, date_to)


_FIELD_FILTERS = (
    ("topic", TicketRow.topic),
    ("application", TicketRow.application),
    ("team", TicketRow.team),
    ("kind", TicketRow.kind),
    ("department", TicketRow.department),
    ("state", TicketRow.state),
    ("priority", TicketRow.priority),
)


def _family_topics(db: Session, name: str) -> list[str]:
    topics = db.scalars(select(distinct(TicketRow.topic))).all()
    return [t for t in topics if topic_family(t) == name]


def apply_filters(db: Session, stmt: Select, f: TicketFilters) -> Select:
    for name, column in _FIELD_FILTERS:
        value = getattr(f, name)
        if value:
            stmt = stmt.where(column == value)
    if f.family:
        # family is derived from the label in Python: expand it to its stored topics
        stmt = stmt.where(TicketRow.topic.in_(_family_topics(db, f.family)))
    if f.topics:
        stmt = stmt.where(TicketRow.topic.in_(f.topics))
    if f.applications:
        stmt = stmt.where(TicketRow.application.in_(f.applications))
    if f.open_only:
        stmt = stmt.where(open_clause())
    return stmt


# ---------- explore query (shared by /rows, /download and the chat stats tools) ----------

SEARCH_COLUMNS = (
    TicketRow.number, TicketRow.caller, TicketRow.description, TicketRow.topic,
    TicketRow.application,
)
NEWEST_FIRST = (TicketRow.opened.desc().nullslast(), TicketRow.id)
RESOLUTION_SORT = "-resolution"  # computed in Python: date arithmetic is not portable SQL
SQL_SORTS = {
    "-opened": NEWEST_FIRST,
    "opened": (TicketRow.opened.asc().nullslast(), TicketRow.id),
    "number": (TicketRow.number, TicketRow.id),
    "topic": (TicketRow.topic, *NEWEST_FIRST),
}


def escape_like(text: str) -> str:
    return text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def explore_select(
    db: Session, scope: str, date_from: str, date_to: str, filters: TicketFilters, q: str,
    noise: str = "show",
) -> Select:
    """Live rows (row, dataset) in scope and period, narrowed by the filters, the search and
    'Hide alerts' (noise=hide drops context tickets, like the insight)."""
    stmt = scoped_select(scope, parse_day(date_from, "date_from"), parse_day(date_to, "date_to"))
    stmt = apply_noise(apply_filters(db, stmt, filters), parse_noise(noise), filters)
    if q.strip():
        like = f"%{escape_like(q.strip())}%"
        stmt = stmt.where(or_(*(col.ilike(like, escape="\\") for col in SEARCH_COLUMNS)))
    return stmt


def resolution_hours(opened: datetime | None, done: datetime | None) -> float | None:
    """Same rule as TicketRowOut.resolution_hours: wall clock, None when missing or negative."""
    if opened is None or done is None:
        return None
    hours = (done.replace(tzinfo=None) - opened.replace(tzinfo=None)).total_seconds() / 3600
    return round(hours, 1) if hours >= 0 else None


def _slowest_first(row: Any) -> tuple[bool, float]:
    """Sort key: longest time to resolve first, unresolved last (row has the 3 timestamps)."""
    hours = resolution_hours(row.opened, row.resolved_at or row.closed_at)
    return (hours is None, -(hours or 0.0))


def _resolution_page(db: Session, stmt: Select, page: int, limit: int) -> list[Row]:
    timestamps = stmt.with_only_columns(
        TicketRow.id, TicketRow.opened, TicketRow.resolved_at, TicketRow.closed_at
    ).order_by(*NEWEST_FIRST)
    ranked = sorted(db.execute(timestamps).all(), key=_slowest_first)
    ids = [r.id for r in ranked[(page - 1) * limit : page * limit]]
    found = {row.id: (row, ds) for row, ds in db.execute(stmt.where(TicketRow.id.in_(ids)))}
    return [found[i] for i in ids]


def sorted_rows(
    db: Session, stmt: Select, sort: str, page: int = 1, limit: int | None = None
) -> list[Row]:
    """(row, dataset) pairs in the requested order: one page, or every row when limit is None."""
    if sort == RESOLUTION_SORT:
        if limit is not None:
            return _resolution_page(db, stmt, page, limit)
        rows = db.execute(stmt.order_by(*NEWEST_FIRST)).all()
        return sorted(rows, key=lambda r: _slowest_first(r[0]))
    stmt = stmt.order_by(*SQL_SORTS[sort])
    if limit is not None:
        stmt = stmt.offset((page - 1) * limit).limit(limit)
    return list(db.execute(stmt).all())


def compiled_rules(db: Session) -> Compiled:
    rules = [
        Rule(kind=r.kind, pattern=r.pattern, label=r.label, priority=r.priority, id=r.id)
        for r in db.scalars(select(TicketRule).where(TicketRule.enabled).order_by(TicketRule.id)).all()
    ]
    return _compile(rules)


@dataclass
class ClassifyStats:
    reclassified: int  # rows run through the rules
    changed: int  # of those, rows whose kind/topic/application changed
    preserved: int  # AI/manual labels left untouched
    moves: list[dict]  # top topic moves: [{"from", "to", "count"}]


def _top_moves(moves: Counter) -> list[dict]:
    ranked = sorted(moves.items(), key=lambda kv: (-kv[1], kv[0]))[:MAX_MOVES]
    return [{"from": a, "to": b, "count": n} for (a, b), n in ranked]


def classify_rows(db: Session, rows: Sequence[TicketRow]) -> ClassifyStats:
    """Relabel rule-sourced rows in place (caller commits); always refresh team."""
    compiled = compiled_rules(db)
    moves: Counter = Counter()
    reclassified = changed = preserved = 0
    for row in rows:
        row.team = norm_group(row.assignment_group)
        if row.label_source in PRESERVED_SOURCES:
            preserved += 1
            continue
        c = classify(row.description, row.incident_type, row.category, row.subcategory, compiled)
        reclassified += 1
        if (row.kind, row.topic, row.application) != (c.kind, c.topic, c.application):
            changed += 1
        if row.topic != c.topic:
            moves[(row.topic, c.topic)] += 1
        row.kind, row.topic, row.application = c.kind, c.topic, c.application
    return ClassifyStats(reclassified, changed, preserved, _top_moves(moves))


def backfill_team(db: Session) -> int:
    """Fill team = norm_group(assignment_group) where empty; returns rows filled."""
    groups = db.scalars(
        select(distinct(TicketRow.assignment_group)).where(TicketRow.team == "")
    ).all()
    filled = 0
    for group in groups:
        team = norm_group(group)
        if not team:
            continue
        result = db.execute(
            update(TicketRow)
            .where(TicketRow.team == "", TicketRow.assignment_group == group)
            .values(team=team)
        )
        filled += result.rowcount
    db.commit()
    return filled


def dataset_bounds(db: Session) -> dict[str, tuple[date | None, date | None]]:
    """First and last opened day per dataset (every stored row)."""
    stmt = (
        select(TicketBatch.dataset, func.min(TicketRow.opened), func.max(TicketRow.opened))
        .join(TicketBatch, TicketBatch.id == TicketRow.batch_id)
        .where(TicketRow.opened.is_not(None))
        .group_by(TicketBatch.dataset)
    )
    found = {ds: (lo.date(), hi.date()) for ds, lo, hi in db.execute(stmt)}
    return {ds: found.get(ds, (None, None)) for ds in DATASETS}


def accounted_through(dataset: str, last: date | None) -> date | None:
    """The last day a dataset's uploads account for: its last opened day, except that walk-ups
    ending on a Friday (or Saturday) also cover the closed weekend through Sunday.

    The one staleness/coverage rule for /sources, /insight, the freshness chip and the R4
    reminder; `data_through`/`last` stay the raw last opened day. Incidents never extend:
    monitoring alerts arrive around the clock, so an incident export without weekend tickets ended
    early. Weekdays are never assumed.
    """
    if last is None or dataset not in WEEKEND_CLOSED or last.weekday() < FRIDAY:
        return last
    return last + timedelta(days=SUNDAY - last.weekday())


def covered_span(
    bounds: dict[str, tuple[date | None, date | None]], datasets: Sequence[str]
) -> tuple[date, date] | None:
    """Days every listed dataset with data covers (dataset_bounds, accounted_through)."""
    present = [ds for ds in datasets if bounds[ds][0]]
    if not present:
        return None
    return (max(bounds[ds][0] for ds in present),
            min(accounted_through(ds, bounds[ds][1]) for ds in present))


# ---------- coverage gaps (one rule for /sources and /insight) ----------


def find_gaps(days: Sequence[date]) -> list[tuple[date, date]]:
    """Empty runs between sorted covered days a step of more than GAP_DAYS apart."""
    one = timedelta(days=1)
    return [(a + one, b - one) for a, b in zip(days, days[1:]) if (b - a).days > GAP_DAYS]


def covering_ack(
    acks: Sequence[TicketGapAck], dataset: str, lo: date, hi: date
) -> TicketGapAck | None:
    """The ack spanning the whole gap; it still holds after a later upload shrinks the gap."""
    return next(
        (a for a in acks if a.dataset == dataset and a.date_from <= lo and a.date_to >= hi), None
    )


def gap_out(dataset: str, lo: date, hi: date, ack: TicketGapAck | None) -> dict:
    """The contract's Gap shape."""
    return {
        "dataset": dataset,
        "from": lo.isoformat(),
        "to": hi.isoformat(),
        "acknowledged": ack is not None,
        "reason": ack.reason if ack else "",
        "ack_id": ack.id if ack else None,
    }


# ---------- Explain (one shape for /rows/{id}/explain and /rules/test) ----------


def rule_ref(rule: Rule | None) -> dict | None:
    """The contract's RuleRef; id is None for shipped rules evaluated outside the DB."""
    if rule is None:
        return None
    return {"id": rule.id, "kind": rule.kind, "pattern": rule.pattern,
            "label": rule.label, "priority": rule.priority}


def explain_payload(e: Explanation) -> dict:
    """The contract's Explain shape for a classifier trace."""
    return {
        "kind": {"value": e.kind, "source": e.kind_source},
        "topic": {"value": e.topic, "source": e.topic_source, "rule": rule_ref(e.topic_rule)},
        "application": {
            "value": e.application, "source": e.app_source, "rule": rule_ref(e.app_rule),
        },
    }
