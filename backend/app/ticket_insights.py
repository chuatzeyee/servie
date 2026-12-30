"""Ticket Analyser insight engine: one period → the `Insight` contract.

Rows are read once with portable SQL — the deduped latest row per ticket number,
scope + Explore filters, one date window spanning the period, its comparison
window, the normal-band history, the spark weeks and the repeat-contact
lookback. Every aggregate is computed in Python on light row tuples.
"""

from __future__ import annotations

import math
from bisect import bisect_left
from collections import Counter, defaultdict
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from typing import NamedTuple

from sqlalchemy import ColumnElement, Row, Select, func, select
from sqlalchemy.orm import Session

from app import clock
from app.models import TicketBatch, TicketGapAck, TicketRow
from app.ticket_periods import (
    WEEK_DAYS, WEEKDAYS, Bucket, Span, bucket_index, buckets, comparison, delta_pct, fmt_day,
    granularity, is_single_week, local_day, monday, overlaps, pct_text, period_label, round1,
    short_span, span_days, whole_months,
)
from app.ticket_store import (
    CLOSED_STATES, DATASETS, TicketFilters, accounted_through, apply_filters, covered_span,
    covering_ack, dataset_bounds, find_gaps, gap_out, hides_context, parse_scope, scoped_select,
)
from app.ticket_service import Answer, service_quality, survey_answers
from app.ticket_taxonomy import app_class, family, family_class, topic_class

COMPARES = ("prev", "yoy", "none")
DATASET_NOUNS = {"interaction": "walk-up", "incident": "incident"}
LABEL_CLASSES = ("demand", "fallback", "context")

REPEAT_DAYS, REPEAT_MIN_EARLIER = 30, 2
NORMAL_WEEKS, NORMAL_MIN_WEEKS = 26, 8
SPARK_WEEKS = 8
MAX_RANK, TOP_TOPIC_SERIES, TOP_RESOLUTION_TOPICS, MAX_FINDINGS = 50, 8, 8, 5
WITHIN_HOURS = {"1d": 24, "3d": 72, "5d": 120}
DELTA_KEYS = ("total", "issues", "enquiries")

SEVERITY = {
    "stale": "warn", "normal": "notable", "volume": "notable", "riser": "notable",
    "new": "notable", "faller": "info", "busiest_day": "info", "concentration": "info",
    "quality": "info",
}
VOLUME_MIN_PCT, VOLUME_MIN_PREV = 10, 20
DELTA_MIN_BASE = 20  # a % change on fewer comparison tickets is noise: totals.delta says it
MOVE_MIN, MOVE_SHARE = 3, 0.5  # riser/faller: |delta| >= max(3, 50% of prev)
NEW_MIN, MAX_RISERS = 3, 2
BUSIEST_DAY_PCT, CONCENTRATION_PCT, QUALITY_PCT = 30, 25, 15


class Tick(NamedTuple):
    """One live ticket, reduced to what the insight needs."""

    dataset: str
    opened: datetime  # naive local wall clock
    day: date
    kind: str
    topic: str
    application: str
    team: str
    department: str
    priority: str
    state: str
    caller: str
    label_source: str
    hours: float | None  # incidents: opened → resolved (else closed); None when missing or negative


class Gap(NamedTuple):
    dataset: str
    start: date
    end: date
    ack: TicketGapAck | None


@dataclass(frozen=True)
class Context:
    """The resolved period of one insight request and its data coverage."""

    span: Span
    prev: Span | None
    compare: str
    grain: str
    label: str
    datasets: tuple[str, ...]
    data_through: dict[str, date | None]  # every dataset: its last opened day (contract)
    accounted: dict[str, date]  # in-scope datasets with data: last day uploads account for
    covered: Span | None  # days every in-scope dataset with data covers
    cut: date | None  # complete data stops inside the period: findings compare up to here
    gaps: tuple[Gap, ...]  # in-scope coverage gaps across the fetched window
    prev_known: bool  # the comparison window overlaps the scope's data
    comparable: tuple[str, ...]  # in-scope datasets the comparison findings may count


# ---------- small helpers ----------


def _wall(dt: datetime | None) -> datetime | None:
    # naive local wall clock as exported; PostgreSQL may tag it with the session zone
    return dt.replace(tzinfo=None) if dt else None


def _nearest_rank(ordered: Sequence[float], pct: int) -> float:
    return ordered[max(0, math.ceil(pct / 100 * len(ordered)) - 1)]


def _median_hours(hours: Sequence[float]) -> float | None:
    return round1(_nearest_rank(sorted(hours), 50)) if hours else None


def _share(n: int, total: int) -> float:
    return round1(n * 100 / total) if total else 0.0


def _num(n: int) -> str:
    return f"{n:,}"


def _iso(d: date | None) -> str | None:
    return d.isoformat() if d else None


def _within(rows: Sequence[Tick], span: Span) -> list[Tick]:
    return [t for t in rows if span[0] <= t.day <= span[1]]


def _kinds(rows: Sequence[Tick]) -> tuple[int, int]:
    kinds = Counter(t.kind for t in rows)
    return kinds["Issue"], kinds["Enquiry"]


# ---------- period resolution ----------

Bounds = dict[str, tuple[date | None, date | None]]


def _scope_bounds(bounds: Bounds, datasets: Sequence[str]) -> tuple[date | None, date | None]:
    present = [bounds[ds] for ds in datasets if bounds[ds][0]]
    if not present:
        return None, None
    return min(lo for lo, _ in present), max(hi for _, hi in present)


def _comparable(bounds: Bounds, datasets: Sequence[str], prev: Span | None) -> tuple[str, ...]:
    """In-scope datasets uploaded since before the comparison starts; when only some are,
    comparison findings count just those (an absent dataset would read as growth)."""
    present = [ds for ds in datasets if bounds[ds][0]]
    whole = [ds for ds in present if prev and bounds[ds][0] <= prev[0]]
    return tuple(whole) if whole and len(whole) < len(present) else tuple(datasets)


def _resolve_span(
    date_from: date | None, date_to: date | None,
    first: date | None, last: date | None, today: date,
) -> Span | None:
    """Open-ended bounds resolve to the scope's data bounds; None = no period at all."""
    lo = date_from or first or date_to
    if lo is None:
        return None
    hi = date_to or last or today
    if hi < lo:  # keep the side the caller chose
        lo, hi = (lo, lo) if date_to is None else (hi, hi)
    return lo, hi


def _fetch_span(span: Span, prev: Span | None) -> Span:
    lo, hi = span
    starts = [lo - timedelta(days=REPEAT_DAYS), monday(hi) - timedelta(weeks=SPARK_WEEKS - 1)]
    if is_single_week(span):
        starts.append(lo - timedelta(weeks=NORMAL_WEEKS))
    if prev:
        starts.append(prev[0])
    return min(starts), hi


# ---------- data access (portable SQL) ----------

_COLUMNS = (
    TicketBatch.dataset, TicketRow.opened, TicketRow.resolved_at, TicketRow.closed_at,
    TicketRow.kind, TicketRow.topic, TicketRow.application, TicketRow.team,
    TicketRow.department, TicketRow.priority, TicketRow.state, TicketRow.caller,
    TicketRow.label_source,
)


def _tick(r: Row) -> Tick:
    opened = _wall(r.opened)
    # time to resolve is an incident measure: a walk-up's close time is minutes at the counter
    done = _wall(r.resolved_at or r.closed_at) if r.dataset == "incident" else None
    hours = (done - opened).total_seconds() / 3600 if done else None
    return Tick(
        r.dataset, opened, opened.date(), r.kind, r.topic, r.application, r.team,
        r.department, r.priority, r.state, r.caller, r.label_source,
        hours if hours is not None and hours >= 0 else None,
    )


def _fetch(db: Session, scope: str, span: Span, filters: TicketFilters) -> list[Tick]:
    stmt = apply_filters(db, scoped_select(scope, *span), filters)
    return [_tick(r) for r in db.execute(stmt.with_only_columns(*_COLUMNS))]


def _opened(dataset: str, column: ColumnElement, lo: date | None, hi: date | None) -> Select:
    """`column` over the dataset's live (deduped) rows: the same input /sources finds gaps in."""
    stmt = scoped_select(dataset, lo, hi).with_only_columns(column)
    return stmt.where(TicketRow.opened.is_not(None))


def _dataset_gaps(db: Session, dataset: str, span: Span) -> list[Span]:
    """Coverage gaps (ticket_store.find_gaps over live rows) overlapping the span."""
    lo, hi = span
    one = timedelta(days=1)
    days = {_wall(v).date() for v in db.scalars(_opened(dataset, TicketRow.opened, lo, hi))}
    before = db.scalar(_opened(dataset, func.max(TicketRow.opened), None, lo - one))
    after = db.scalar(_opened(dataset, func.min(TicketRow.opened), hi + one, None))
    anchors = sorted(days | {_wall(v).date() for v in (before, after) if v})
    return [gap for gap in find_gaps(anchors) if overlaps(gap, span)]


def _gaps(db: Session, datasets: Sequence[str], span: Span) -> list[Gap]:
    acks = db.scalars(select(TicketGapAck).where(TicketGapAck.dataset.in_(datasets))).all()
    return [
        Gap(ds, start, end, covering_ack(acks, ds, start, end))
        for ds in datasets
        for start, end in _dataset_gaps(db, ds, span)
    ]


def _gap_out(gap: Gap) -> dict:
    return gap_out(gap.dataset, gap.start, gap.end, gap.ack)


def _upload_day(db: Session, dataset: str, last: date) -> date | None:
    """Local day the newest export holding the dataset's last ticket day was uploaded."""
    newest = scoped_select(dataset, last, last).with_only_columns(func.max(TicketBatch.created_at))
    return local_day(db.scalar(newest))


def _complete(dataset: str, last: date, uploaded: date | None) -> date:
    """Last complete day: an export pulled during its last day stops part-way through it."""
    if not uploaded or uploaded <= last:
        return last - timedelta(days=1)
    return accounted_through(dataset, last)


def _coverage(
    db: Session, through: dict[str, date | None], datasets: Sequence[str], span: Span
) -> tuple[dict[str, date], date | None]:
    """(the day each in-scope dataset with data is accounted for through — what the stale
    check expects; the last day findings may compare, None when the whole period is)."""
    uploads = {ds: _upload_day(db, ds, through[ds]) for ds in datasets if through[ds]}
    accounted = {ds: accounted_through(ds, through[ds]) for ds in uploads}
    done = [_complete(ds, through[ds], up) for ds, up in uploads.items()]
    last = min(done) if done else span[0] - timedelta(days=1)
    return accounted, last if last < span[1] else None


# ---------- series ----------


def _bucketed(rows: Sequence[Tick], cells: Sequence[Bucket], grain: str) -> list[list[Tick]]:
    groups: list[list[Tick]] = [[] for _ in cells]
    for t in rows:
        i = bucket_index(t.day, cells[0].start, grain) if cells else -1
        if 0 <= i < len(groups):
            groups[i].append(t)
    return groups


def _point(ctx: Context, b: Bucket, rows: Sequence[Tick], prev: int | None) -> dict:
    through = ctx.covered[1] if ctx.covered else None
    issues, enquiries = _kinds(rows)
    outside = b.start < ctx.span[0] or b.end > ctx.span[1]
    return {
        "key": b.key, "label": b.label, "total": len(rows), "issues": issues,
        "enquiries": enquiries, "prev": prev,
        "partial": outside or through is None or b.end > through,
        "gap": any(overlaps((g.start, g.end), (b.start, b.end)) for g in ctx.gaps),
        "median_resolution_hours": _median_hours([t.hours for t in rows if t.hours is not None]),
    }


def _series(
    ctx: Context, cells: Sequence[Bucket], groups: Sequence[list[Tick]],
    prev_groups: Sequence[list[Tick]] | None,
) -> list[dict]:
    """Zero-filled buckets; `prev` aligned by bucket index in the comparison window."""
    def prev_at(i: int) -> int | None:
        return len(prev_groups[i]) if prev_groups is not None and i < len(prev_groups) else None

    return [_point(ctx, b, rows, prev_at(i)) for i, (b, rows) in enumerate(zip(cells, groups))]


def _spark(rows: Sequence[Tick], end: date) -> list[dict]:
    """Trailing weekly totals: SPARK_WEEKS Monday-start weeks ending with `end`'s week."""
    start = monday(end) - timedelta(weeks=SPARK_WEEKS - 1)
    weeks = buckets((start, end), "week")
    out = []
    for b, group in zip(weeks, _bucketed(_within(rows, (start, end)), weeks, "week")):
        issues, enquiries = _kinds(group)
        out.append({"key": b.key, "total": len(group), "issues": issues, "enquiries": enquiries})
    return out


def _topic_series(cur: Sequence[Tick], groups: Sequence[list[Tick]]) -> list[dict]:
    counts = Counter(t.topic for t in cur if topic_class(t.topic) == "demand")
    top = sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))[:TOP_TOPIC_SERIES]
    return [
        {"label": label, "points": [sum(t.topic == label for t in g) for g in groups]}
        for label, _ in top
    ]


# ---------- totals and normal band ----------


def _is_open(state: str) -> bool:
    return bool(state) and not state.lower().startswith(CLOSED_STATES)


def _visible(rows: Sequence[Tick], hide_context: bool) -> list[Tick]:
    """'Hide alerts': context tickets (monitoring alerts, facilities) leave every figure."""
    return [t for t in rows if not hide_context or topic_class(t.topic) != "context"]


def _totals(rows: Sequence[Tick], every: Sequence[Tick] | None = None) -> dict:
    """Totals of the shown rows. by_class counts `every` row, hidden ones included, so
    by_class can sum to more than total; `hidden` is how many rows were left out (0 when
    nothing is hidden), so total + hidden is every ticket of the window."""
    issues, enquiries = _kinds(rows)
    datasets = Counter(t.dataset for t in rows)
    classes = Counter(topic_class(t.topic) for t in (rows if every is None else every))
    return {
        "total": len(rows), "issues": issues, "enquiries": enquiries,
        "by_dataset": {ds: datasets[ds] for ds in DATASETS},
        "by_class": {c: classes[c] for c in LABEL_CLASSES},
        "hidden": 0 if every is None else len(every) - len(rows),
        "open": sum(_is_open(t.state) for t in rows),
    }


def _fully_covered(week: Span, ctx: Context) -> bool:
    if ctx.covered is None or week[0] < ctx.covered[0] or week[1] > ctx.covered[1]:
        return False
    return not any(overlaps((g.start, g.end), week) for g in ctx.gaps)


def _normal(ctx: Context, rows: Sequence[Tick], total: int) -> dict | None:
    """p10/median/p90 of the covered weeks before a single Mon–Sun week period."""
    if not is_single_week(ctx.span) or ctx.cut:  # a cut-short week is never 'below normal'
        return None
    weekly = Counter(monday(t.day) for t in rows if t.day < ctx.span[0])
    starts = (ctx.span[0] - timedelta(weeks=k) for k in range(1, NORMAL_WEEKS + 1))
    history = sorted(
        weekly[ws] for ws in starts if _fully_covered((ws, ws + timedelta(days=6)), ctx)
    )
    if len(history) < NORMAL_MIN_WEEKS:
        return None
    p10, median, p90 = (_nearest_rank(history, p) for p in (10, 50, 90))
    status = "below" if total < p10 else "above" if total > p90 else "within"
    return {"p10": p10, "median": median, "p90": p90, "status": status, "weeks": len(history)}


class Window(NamedTuple):
    """The shown rows of the period and its comparison, and every row of each."""

    cur: list[Tick]
    prev: list[Tick]
    all_cur: list[Tick]
    all_prev: list[Tick]


def _compared(ctx: Context, w: Window) -> tuple[Span | None, Window]:
    """The comparison window totals.prev counts and the rows on both sides of it: the whole
    period against the whole comparison, or, when the data stops inside the period (cut), its
    complete leading days against as many leading comparison days; tickets after the cut day
    (another dataset runs later) stay out of the change. None when no complete day is left."""
    if ctx.prev is None or (ctx.cut is not None and ctx.cut < ctx.span[0]):
        return None, Window([], [], [], [])
    if ctx.cut is None:
        return ctx.prev, w
    days, lead = (ctx.span[0], ctx.cut), (ctx.prev[0], ctx.prev[0] + (ctx.cut - ctx.span[0]))
    return lead, Window(_within(w.cur, days), _within(w.prev, lead),
                        _within(w.all_cur, days), _within(w.all_prev, lead))


def _change_pct(cur: int, before: int) -> float | None:
    return delta_pct(cur, before) if before >= DELTA_MIN_BASE else None


def _insight_totals(ctx: Context, w: Window, rows: Sequence[Tick]) -> dict:
    """delta is the count change; delta_pct is null when nothing fair is compared or the
    comparison has fewer than DELTA_MIN_BASE tickets (show delta alone then). Both compare
    `compared` (the period's tickets through compared_to when the data stops inside it)."""
    totals = _totals(w.cur, w.all_cur)
    span, both = _compared(ctx, w)
    before = _totals(both.prev, both.all_prev) if span else None
    now = _totals(both.cur, both.all_cur) if span else None
    return {
        **totals,
        "prev": before,
        "prev_from": _iso(span[0]) if span else None,
        "prev_to": _iso(span[1]) if span else None,
        "compared": now["total"] if now else None,
        "compared_to": _iso(ctx.cut) if span and ctx.cut else None,
        "delta": {k: now[k] - before[k] if before else None for k in DELTA_KEYS},
        "delta_pct": {k: _change_pct(now[k], before[k]) if before else None
                      for k in DELTA_KEYS},
        "normal": _normal(ctx, rows, totals["total"]),
    }


# ---------- rankings ----------


def _demand(_: str) -> str:
    return "demand"


@dataclass(frozen=True)
class Dimension:
    label_of: Callable[[Tick], str]
    cls_of: Callable[[str], str]
    with_family: bool = False


DIMENSIONS: dict[str, Dimension] = {
    "topics": Dimension(lambda t: t.topic, topic_class, with_family=True),
    "families": Dimension(lambda t: family(t.topic), family_class),
    "applications": Dimension(lambda t: t.application, app_class),
    "teams": Dimension(lambda t: t.team, _demand),
    "departments": Dimension(lambda t: t.department, _demand),
    "priorities": Dimension(lambda t: t.priority, _demand),
}


def _rank_row(
    label: str, counts: tuple[int, int, int], before: int | None, total: int, dim: Dimension
) -> dict:
    """`before` is None when nothing is compared (compare=none or a window before any data)."""
    n, issues, enquiries = counts
    row = {
        "label": label, "count": n, "prev": before,
        "delta": None if before is None else n - before,
        "delta_pct": delta_pct(n, before),
        "issues": issues, "enquiries": enquiries, "share": _share(n, total),
        "cls": dim.cls_of(label), "new": before == 0 and n >= NEW_MIN,
    }
    if dim.with_family:
        row["family"] = family(label)
    return row


def _rank(
    cur: Sequence[Tick], prev: Sequence[Tick] | None, dim: Dimension, hidden: frozenset[str]
) -> list[dict]:
    """Count desc then label; rows of a `hidden` class never rank, nor do empty labels."""
    counts: Counter = Counter()
    issues: Counter = Counter()
    for t in cur:
        label = dim.label_of(t)
        if label:
            counts[label] += 1
            issues[label] += t.kind == "Issue"
    enquiries = Counter(dim.label_of(t) for t in cur if t.kind == "Enquiry")
    before = Counter(dim.label_of(t) for t in prev) if prev is not None else None
    ranked = sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))
    shown = [(label, n) for label, n in ranked if dim.cls_of(label) not in hidden]
    return [
        _rank_row(label, (n, issues[label], enquiries[label]),
                  before[label] if before is not None else None, len(cur), dim)
        for label, n in shown[:MAX_RANK]
    ]


def _hidden_classes(noise: str, hide_context: bool) -> frozenset[str]:
    """noise=hide keeps fallback labels out of the rankings (they stay in the totals), and
    context labels too unless the filter asked for them by name."""
    if noise != "hide":
        return frozenset()
    return frozenset({"fallback", "context"} if hide_context else {"fallback"})


def _rankings(
    cur: Sequence[Tick], prev: Sequence[Tick] | None, hidden: frozenset[str]
) -> dict[str, list[dict]]:
    return {name: _rank(cur, prev, dim, hidden) for name, dim in DIMENSIONS.items()}


# ---------- heatmap, resolution, repeat, quality ----------


def _heatmap(rows: Sequence[Tick]) -> dict:
    cells = [[0] * 24 for _ in range(7)]  # Monday first, hour 0–23
    for t in rows:
        cells[t.opened.weekday()][t.opened.hour] += 1
    return {"cells": cells, "max": max(max(row) for row in cells)}


def _hour_groups(rows: Sequence[Tick], key: Callable[[Tick], str]) -> list[dict]:
    groups: dict[str, list[float]] = defaultdict(list)
    for t in rows:
        if key(t):
            groups[key(t)].append(t.hours)
    return [
        {"label": label, "count": len(hours), "median_hours": _median_hours(hours)}
        for label, hours in groups.items()
    ]


def _resolution(rows: Sequence[Tick]) -> dict | None:
    timed = [t for t in rows if t.hours is not None]
    if not timed:
        return None
    hours = sorted(t.hours for t in timed)
    n = len(hours)
    topics = _hour_groups(timed, lambda t: t.topic)
    return {
        "count": n,
        "median_hours": round1(_nearest_rank(hours, 50)),
        "p90_hours": round1(_nearest_rank(hours, 90)),
        "within": {k: _share(sum(h <= cap for h in hours), n) for k, cap in WITHIN_HOURS.items()},
        "by_priority": sorted(_hour_groups(timed, lambda t: t.priority), key=lambda g: g["label"]),
        "by_topic": sorted(topics, key=lambda g: (-g["count"], g["label"]))[:TOP_RESOLUTION_TOPICS],
    }


def _repeat(rows: Sequence[Tick], span: Span, total: int) -> dict:
    """A period ticket repeats when its caller had >= 2 tickets in the 30 days before it."""
    by_caller: dict[str, list[datetime]] = defaultdict(list)
    for t in rows:
        if t.caller:
            by_caller[t.caller].append(t.opened)
    tickets, callers = 0, set()
    window = timedelta(days=REPEAT_DAYS)
    for caller, times in by_caller.items():
        times.sort()
        for i, when in enumerate(times):
            in_period = span[0] <= when.date() <= span[1]
            if in_period and i - bisect_left(times, when - window) >= REPEAT_MIN_EARLIER:
                tickets += 1
                callers.add(caller)
    return {"share": _share(tickets, total), "tickets": tickets, "callers": len(callers)}


def _quality(rows: Sequence[Tick], every: Sequence[Tick] | None = None) -> dict:
    """Label quality of the shown rows; `context` counts every row, hidden ones included."""
    classes = Counter(topic_class(t.topic) for t in rows)
    sources = Counter(t.label_source for t in rows)
    context = Counter(topic_class(t.topic) for t in (rows if every is None else every))
    return {
        "fallback": classes["fallback"],
        "fallback_pct": _share(classes["fallback"], len(rows)),
        "context": context["context"],
        "ai_labelled": sources["ai"],
        "manual": sources["manual"],
        "unclassified": sum(t.topic.startswith("Unclassified") for t in rows),
    }


# ---------- findings ----------


class Move(NamedTuple):
    label: str
    count: int
    prev: int

    @property
    def delta(self) -> int:
        return self.count - self.prev


def _finding(kind: str, text: str, topic: str | None = None) -> dict:
    return {
        "id": f"{kind}:{topic}" if topic else kind, "kind": kind, "severity": SEVERITY[kind],
        "text": text, "filter": {"topic": topic} if topic else None,
    }


def _noun(span: Span) -> str:
    if span_days(span) == 7:
        return "week"
    return "month" if whole_months(span) == 1 else "period"


def _short(ctx: Context) -> bool:
    """A period under a week compares with the same weekdays one week earlier."""
    return ctx.compare == "prev" and span_days(ctx.span) < WEEK_DAYS


def _against(ctx: Context) -> str:
    if _short(ctx):
        return "the same days last week"
    noun = _noun(ctx.span)
    return f"the previous {noun}" if ctx.compare == "prev" else f"the same {noun} last year"


def _same_days(ctx: Context, fair: Fair) -> str:
    """'the same days of the previous week', or just 'the same days last week'."""
    if _short(ctx) or not fair.days:
        return _against(ctx)
    return f"the same days of {_against(ctx)}"


def _stale_text(
    datasets: Sequence[str], through: dict[str, date | None], expected: date | None,
    accounted: dict[str, date] | None = None,
) -> str | None:
    """Names each in-scope dataset whose uploads stop before `expected`; the text gives the
    raw last day, the check the accounted one (a closed walk-up weekend is not missing)."""
    with_data = [ds for ds in datasets if through[ds]]
    if not with_data:
        noun = DATASET_NOUNS[datasets[0]] if len(datasets) == 1 else "ticket"
        return f"No {noun} data uploaded yet. Upload an export"
    late = [ds for ds in with_data if expected and (accounted or through)[ds] < expected]
    if not late:
        return None
    parts = " or ".join(f"{DATASET_NOUNS[ds]} data after {fmt_day(through[ds], False)}"
                        for ds in late)
    return f"No {parts}. Upload the latest export{'s' if len(late) > 1 else ''}"


def _stale(ctx: Context, today: date) -> list[dict]:
    # one-day grace: an export pulled today never covers today
    expected = min(ctx.span[1], today - timedelta(days=1))
    text = _stale_text(ctx.datasets, ctx.data_through, expected, ctx.accounted)
    return [_finding("stale", text)] if text else []


class Fair(NamedTuple):  # the like-for-like windows the comparison findings use
    cur: list[Tick]
    prev: list[Tick]
    days: Span | None  # the period's complete leading days when data stops inside it
    only: str | None = None  # the one dataset compared when another lacks the comparison


def _fair(ctx: Context, cur: Sequence[Tick], prev: Sequence[Tick]) -> Fair | None:
    """The whole period, or its complete leading days against as many leading comparison
    days; None when no complete day is left to compare."""
    only = ctx.comparable[0] if ctx.comparable != ctx.datasets else None
    cur, prev = ([t for t in rows if t.dataset in ctx.comparable] for rows in (cur, prev))
    if ctx.cut is None:
        return Fair(list(cur), list(prev), None, only)
    if ctx.cut < ctx.span[0]:
        return None
    days = (ctx.span[0], ctx.cut)
    lead = (ctx.prev[0], ctx.prev[0] + (ctx.cut - ctx.span[0])) if ctx.prev else days
    return Fair(_within(cur, days), _within(prev, lead), days, only)


def _over(fair: Fair) -> str:
    among = f" among {DATASET_NOUNS[fair.only]}s" if fair.only else ""
    return among + (f" over {short_span(fair.days)}" if fair.days else "")


def _normal_finding(totals: dict) -> list[dict]:
    normal = totals["normal"]
    if not normal or normal["status"] == "within":
        return []
    usual = f"{_num(normal['p10'])}-{_num(normal['p90'])}"
    text = f"Volume {normal['status']} normal: {_num(totals['total'])} tickets vs usual {usual}"
    return [_finding("normal", text)]


def _volume_finding(ctx: Context, fair: Fair | None) -> list[dict]:
    if fair is None or ctx.prev is None:
        return []
    now, before = len(fair.cur), len(fair.prev)
    change = delta_pct(now, before)
    if change is None or abs(change) < VOLUME_MIN_PCT or before < VOLUME_MIN_PREV:
        return []
    direction = "up" if change > 0 else "down"
    where = f" over {short_span(fair.days)} vs" if fair.days else " on"
    subject = f"{DATASET_NOUNS[fair.only].capitalize()}s" if fair.only else "Tickets"
    text = (f"{subject} {direction} {pct_text(abs(change))}{where} {_same_days(ctx, fair)} "
            f"({_num(now)} vs {_num(before)})")
    return [_finding("volume", text)]


def _moves(cur: Sequence[Tick], prev: Sequence[Tick]) -> list[Move]:
    """Demand topics in either window with their counts in both."""
    now = Counter(t.topic for t in cur if topic_class(t.topic) == "demand")
    before = Counter(t.topic for t in prev if topic_class(t.topic) == "demand")
    return [Move(label, now[label], before[label]) for label in sorted(set(now) | set(before))]


def _moved(move: Move) -> bool:
    return abs(move.delta) >= max(MOVE_MIN, MOVE_SHARE * move.prev)


def _topic_findings(ctx: Context, fair: Fair | None) -> list[dict]:
    """Risers (top 2), the biggest new topic, then the biggest faller."""
    if not ctx.prev_known or fair is None:
        return []
    moves, over = _moves(fair.cur, fair.prev), _over(fair)
    none = f"none {'on' if fair.days or _short(ctx) else 'in'} {_same_days(ctx, fair)}"
    # a topic absent from the comparison is reported once, as new
    risers = [m for m in moves if m.prev and m.delta > 0 and _moved(m)]
    fresh = [m for m in moves if not m.prev and m.count >= NEW_MIN]
    fallers = [m for m in moves if m.delta < 0 and _moved(m)]
    out = [
        _finding("riser", f"{m.label} rose to {_num(m.count)} (+{_num(m.delta)}){over}", m.label)
        for m in sorted(risers, key=lambda m: (-m.delta, m.label))[:MAX_RISERS]
    ]
    out += [
        _finding("new", f"{m.label}: {_num(m.count)} tickets{over}, {none}", m.label)
        for m in sorted(fresh, key=lambda m: (-m.count, m.label))[:1]
    ]
    out += [
        _finding("faller", f"{m.label} fell to {_num(m.count)} (-{_num(-m.delta)}){over}", m.label)
        for m in sorted(fallers, key=lambda m: (m.delta, m.label))[:1]
    ]
    return out


def _busiest_day(ctx: Context, series: Sequence[dict], total: int) -> list[dict]:
    days = span_days(ctx.span)
    if ctx.cut or ctx.grain != "day" or days < 2 or not total:  # shares of a cut period mislead
        return []
    top = max(series, key=lambda p: p["total"])  # first of equals = earliest day
    share = _share(top["total"], total)
    if share < BUSIEST_DAY_PCT:
        return []
    day = date.fromisoformat(top["key"])
    name = WEEKDAYS[day.weekday()] + ("" if days <= 7 else f" {fmt_day(day, False)}")
    return [_finding("busiest_day", f"{name} carried {pct_text(share)} of the {_noun(ctx.span)}")]


def _mix_findings(moves: Sequence[Move], total: int, quality: dict) -> list[dict]:
    out = []
    top = min(moves, key=lambda m: (-m.count, m.label), default=None)
    if top and total and _share(top.count, total) >= CONCENTRATION_PCT:
        text = f"{top.label} made up {pct_text(_share(top.count, total))} of tickets"
        out.append(_finding("concentration", text, top.label))
    if quality["fallback_pct"] >= QUALITY_PCT:
        text = f"{pct_text(quality['fallback_pct'])} of tickets are labelled by category only"
        out.append(_finding("quality", f"{text}. Review the rules"))
    return out


def _findings(
    ctx: Context, today: date, totals: dict, series: Sequence[dict],
    fair: Fair | None, moves: Sequence[Move], quality: dict,
) -> list[dict]:
    """Deterministic, most significant first, at most five. Comparisons
    use the like-for-like `fair` windows; mix findings describe the whole period."""
    found = [
        *_stale(ctx, today),
        *_normal_finding(totals),
        *_volume_finding(ctx, fair),
        *_topic_findings(ctx, fair),
        *_busiest_day(ctx, series, totals["total"]),
        *_mix_findings(moves, totals["total"], quality),
    ]
    return found[:MAX_FINDINGS]


# ---------- assembly ----------


def _period(ctx: Context) -> dict:
    lo, hi = ctx.span
    return {
        "date_from": lo.isoformat(), "date_to": hi.isoformat(), "label": ctx.label,
        "days": span_days(ctx.span), "granularity": ctx.grain, "compare": ctx.compare,
        "prev_from": _iso(ctx.prev[0]) if ctx.prev else None,
        "prev_to": _iso(ctx.prev[1]) if ctx.prev else None,
        "data_through": {ds: _iso(d) for ds, d in ctx.data_through.items()},
        "partial": ctx.covered is None or hi > ctx.covered[1],
        "gaps": [_gap_out(g) for g in ctx.gaps if overlaps((g.start, g.end), ctx.span)],
    }


def _window(ctx: Context, every: Sequence[Tick], shown: Sequence[Tick]) -> Window:
    def part(rows: Sequence[Tick], span: Span | None) -> list[Tick]:
        return _within(rows, span) if span else []

    return Window(part(shown, ctx.span), part(shown, ctx.prev),
                  part(every, ctx.span), part(every, ctx.prev))


def _assemble(
    ctx: Context, every: Sequence[Tick], noise: str, hide_context: bool, today: date,
    answers: Sequence[Answer] = (),
) -> dict:
    """Every figure is computed over the shown rows (noise=hide leaves context tickets out);
    by_class and quality.context still count them so the UI can say how many it hid."""
    rows = _visible(every, hide_context)
    w = _window(ctx, every, rows)
    cur, prev = w.cur, w.prev
    cells = buckets(ctx.span, ctx.grain)
    groups = _bucketed(cur, cells, ctx.grain)
    prev_groups = _bucketed(prev, buckets(ctx.prev, ctx.grain), ctx.grain) if ctx.prev else None
    totals = _insight_totals(ctx, w, rows)
    series = _series(ctx, cells, groups, prev_groups)
    quality = _quality(cur, w.all_cur)
    hidden = _hidden_classes(noise, hide_context)
    return {
        "period": _period(ctx),
        "totals": totals,
        "series": series,
        "spark": _spark(rows, ctx.span[1]),
        **_rankings(cur, prev if ctx.prev_known else None, hidden),
        "topic_series": _topic_series(cur, groups),
        "heatmap": _heatmap(cur),
        "resolution": _resolution(cur),
        "repeat": _repeat(rows, ctx.span, len(cur)),
        "findings": _findings(ctx, today, totals, series, _fair(ctx, cur, prev),
                              _moves(cur, prev), quality),
        "quality": quality,
        "service": service_quality(cur, prev if ctx.prev else None, ctx.span, ctx.prev, cells,
                                   ctx.grain, answers),
    }


def _empty_insight(
    label: str, compare: str, datasets: Sequence[str], through: dict[str, date | None]
) -> dict:
    """No period at all: an open-ended query over a scope without data."""
    zero = _totals([])
    period = {
        "date_from": None, "date_to": None, "label": label, "days": 0, "granularity": "day",
        "compare": compare, "prev_from": None, "prev_to": None,
        "data_through": {ds: _iso(d) for ds, d in through.items()}, "partial": True, "gaps": [],
    }
    stale = _stale_text(datasets, through, None)
    return {
        "period": period,
        "totals": {**zero, "prev": None if compare == "none" else zero,
                   "prev_from": None, "prev_to": None, "compared": None, "compared_to": None,
                   "delta": dict.fromkeys(DELTA_KEYS),
                   "delta_pct": dict.fromkeys(DELTA_KEYS), "normal": None},
        "series": [], "spark": [], **_rankings([], None, frozenset()), "topic_series": [],
        "heatmap": _heatmap([]), "resolution": None,
        "repeat": {"share": 0.0, "tickets": 0, "callers": 0},
        "findings": [_finding("stale", stale)] if stale else [],
        "quality": _quality([]),
        "service": service_quality([], None, (date.min, date.min), None, [], "day", []),
    }


def build_insight(
    db: Session, scope: str, date_from: date | None, date_to: date | None, compare: str,
    noise: str, filters: TicketFilters, today: date | None = None,
) -> dict:
    """The `Insight` contract for one period; `today` defaults to the local day."""
    return build_insight_with_cut(
        db, scope, date_from, date_to, compare, noise, filters, today)[0]


def build_insight_with_cut(
    db: Session, scope: str, date_from: date | None, date_to: date | None, compare: str,
    noise: str, filters: TicketFilters, today: date | None = None,
) -> tuple[dict, date | None]:
    """build_insight plus the last day its comparison findings cover (None = the whole
    period), so the /analyse digest qualifies its change % on the same signal."""
    today = today or clock.today()  # the day its cache entry is keyed by, not the server's UTC one
    scope = parse_scope(scope)
    datasets = (scope,) if scope else DATASETS
    bounds = dataset_bounds(db)
    through = {ds: bounds[ds][1] for ds in DATASETS}
    label = period_label(date_from, date_to)
    first, last = _scope_bounds(bounds, datasets)
    span = _resolve_span(date_from, date_to, first, last, today)
    if span is None:
        return _empty_insight(label, compare, datasets, through), None
    prev = comparison(span, compare)
    fetch = _fetch_span(span, prev)
    accounted, cut = _coverage(db, through, datasets, span)
    ctx = Context(
        span=span, prev=prev, compare=compare, grain=granularity(span), label=label,
        datasets=datasets, data_through=through, accounted=accounted,
        covered=covered_span(bounds, datasets), cut=cut, gaps=tuple(_gaps(db, datasets, fetch)),
        prev_known=prev is not None and first is not None and first <= prev[1],
        comparable=_comparable(bounds, datasets, prev),
    )
    rows = _fetch(db, scope, fetch, filters)
    answers = survey_answers(db, (prev[0] if prev else span[0], span[1]))
    return _assemble(ctx, rows, noise, hides_context(noise, filters), today, answers), cut
