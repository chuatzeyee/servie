"""Ticket Analyser insight: GET /insight and the AI/local narrative POST /analyse."""

from __future__ import annotations

import logging
from dataclasses import dataclass
from datetime import date, timedelta

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.access import Level, require_access
from app import clock
from app.ticket_cache import cached
from app.ai import openai_api
from app.ai import provider as ai_provider
from app.db import get_db
from app.envelope import ok
from app.models import User
from app.org_profile import ticket_words
from app.ticket_insights import COMPARES, build_insight_with_cut
from app.ticket_periods import WEEK_DAYS, WEEKDAYS, fmt_day, pct_text
from app.ticket_store import NOISES, TicketFilters, parse_day, parse_scope, ticket_filters
from app.ticket_taxonomy import FALLBACK_APP

router = APIRouter(prefix="/api/tickets", tags=["tickets"])

tickets_view = require_access("tickets", Level.view)
tickets_edit = require_access("tickets", Level.edit)
logger = logging.getLogger(__name__)

TOP_DIGEST = 10
BUSIEST_DAYS = 5
SPIKE_FACTOR = 1.5


def source_name(scope: str) -> str:
    """What the narrative is about, named for the AI prompt (walk-ups are not incidents)."""
    words = ticket_words()
    return " and ".join(words[f"{ds}_source"] for ds in ((scope,) if scope else ("interaction", "incident")))


@dataclass(frozen=True)
class InsightParams:
    scope: str
    date_from: date | None
    date_to: date | None
    compare: str
    noise: str


def insight_params(
    scope: str = "", date_from: str = "", date_to: str = "", compare: str = "prev",
    noise: str = "hide",
) -> InsightParams:
    """FastAPI dependency: the period query shared by /insight and /analyse."""
    lo, hi = parse_day(date_from, "date_from"), parse_day(date_to, "date_to")
    if lo and hi and lo > hi:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "date_from must not be after date_to")
    if compare not in COMPARES:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "compare must be prev, yoy or none")
    if noise not in NOISES:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "noise must be hide or show")
    return InsightParams(parse_scope(scope), lo, hi, compare, noise)


def _insight(db: Session, p: InsightParams, filters: TicketFilters) -> tuple[dict, date | None]:
    """The Insight and the last day its comparison findings cover (None = whole period)."""
    return build_insight_with_cut(
        db, p.scope, p.date_from, p.date_to, p.compare, p.noise, filters)


def _insight_key(p: InsightParams, filters: TicketFilters) -> tuple:
    return ("insight", repr(p), repr(filters))


@router.get("/insight")
def insight(
    p: InsightParams = Depends(insight_params),
    filters: TicketFilters = Depends(ticket_filters),
    user: User = Depends(tickets_view),
    db: Session = Depends(get_db),
) -> dict:
    return ok(cached(_insight_key(p, filters), lambda: _insight(db, p, filters)[0]))


def cached_insight(
    db: Session, scope: str, lo: date, hi: date, compare: str, noise: str = "hide"
) -> dict:
    """GET /insight's answer for a plain period (no Explore filters), through the same cache
    entry, so the Brief, Home, the warm-up and every other reader compute each period once."""
    p = insight_params(scope, lo.isoformat(), hi.isoformat(), compare, noise)
    f = ticket_filters()
    return cached(_insight_key(p, f), lambda: _insight(db, p, f)[0])


# ---------- the digest the narrative is written from ----------


def _total_lines(data: dict, cut: date | None) -> list[str]:
    period, totals = data["period"], data["totals"]
    total = totals["total"]
    lines = [
        f"Period: {period['label']} ({period['date_from']} to {period['date_to']})",
        f"Total tickets: {total:,}",
        f"Issues: {totals['issues']:,} ({pct_text(100 * totals['issues'] / total)}), "
        f"Enquiries: {totals['enquiries']:,} ({pct_text(100 * totals['enquiries'] / total)})",
    ]
    if totals["prev"] is not None:
        # totals.prev is like-for-like: the same leading days when the data stops inside the
        # period; the % is null on a base under 20 tickets
        change = totals["delta_pct"]["total"]
        lines.append(
            f"Comparison period {totals['prev_from']} to {totals['prev_to']}: "
            f"{totals['prev']['total']:,} tickets"
            + (f", against {totals['compared']:,} of this period's through {totals['compared_to']}"
               if totals["compared"] != total else "")
            + (f" (change {change:+.1f}%)" if change is not None else "")
        )
    lines.append(_class_line(totals))
    if cut:
        lines.append(_cut_note(period, cut))
    return lines


def _class_line(totals: dict) -> str:
    """Under noise=hide the alerts are not in the total, so they are not 'of which' it."""
    by_class, hidden = totals["by_class"], totals["hidden"]
    fallback = f"generic or category fallback labels: {by_class['fallback']:,}"
    if hidden:
        return (f"Monitoring alerts/facilities left out of every figure below: {hidden:,}. "
                f"Of the total, {fallback}")
    return (f"Of which monitoring alerts/facilities (not IT demand): {by_class['context']:,}; "
            + fallback)


def _cut_note(period: dict, cut: date) -> str:
    if cut.isoformat() < period["date_from"]:
        return ("Note: no complete day of this period has been uploaded yet, so the key "
                "findings draw no comparison.")
    return (f"Note: the uploaded data runs only through {cut.isoformat()}, so the period is "
            "incomplete; the change figures and key findings compare the same days only.")


def _ranked_lines(title: str, rows: list[dict]) -> list[str]:
    return [f"\n{title}:"] + [f"- {r['label']}: {r['count']:,}" for r in rows[:TOP_DIGEST]]


def _peak_lines(series: list[dict], granularity: str, total: int) -> list[str]:
    if granularity == "day":
        busiest = [p for p in sorted(series, key=lambda p: -p["total"]) if p["total"]]
        return [f"\nBusiest {BUSIEST_DAYS} days:"] + [
            f"- {p['key']}: {p['total']:,}" for p in busiest[:BUSIEST_DAYS]
        ]
    avg = total / max(len(series), 1)
    spikes = [p for p in series if p["total"] > SPIKE_FACTOR * avg]
    if not spikes:
        return []
    return [f"\n{granularity.title()}s well above average ({avg:.0f}/{granularity}):"] + [
        f"- {p['key']}: {p['total']:,}" for p in spikes
    ]


def _calendar_lines(data: dict) -> list[str]:
    series = data["series"]
    granularity = data["period"]["granularity"]
    lines = [f"\nTickets per {granularity}:"] + [f"- {p['key']}: {p['total']:,}" for p in series]
    lines += _peak_lines(series, granularity, data["totals"]["total"])
    weekdays = [sum(row) for row in data["heatmap"]["cells"]]
    lines.append("\nBy weekday:")
    lines += [f"- {WEEKDAYS[i]}: {n:,}" for i, n in enumerate(weekdays) if n]
    return lines


def _resolution_lines(resolution: dict | None) -> list[str]:
    if resolution is None:
        return []
    within = resolution["within"]
    return [
        "\nTime to resolve:",
        f"- {resolution['count']:,} resolved tickets; median {resolution['median_hours']} h, "
        f"90th percentile {resolution['p90_hours']} h",
        f"- within 1 day {within['1d']}%, 3 days {within['3d']}%, 5 days {within['5d']}%",
    ]


def build_digest(data: dict, scope: str, cut: date | None) -> str:
    """Plain-text statistics for the narrative, built from the same Insight the Brief shows;
    `cut` (build_insight_with_cut) is the last day its comparison findings cover."""
    named_apps = [r for r in data["applications"] if r["label"] != FALLBACK_APP]
    lines = [f"Source: {source_name(scope)}", *_total_lines(data, cut)]
    if data["findings"]:
        lines.append("\nKey findings:")
        lines += [f"- {f['text']}" for f in data["findings"]]
    lines += _ranked_lines(f"Top {TOP_DIGEST} topics", data["topics"])
    lines += _ranked_lines(f"Top {TOP_DIGEST} applications (named)", named_apps)
    lines += _calendar_lines(data)
    lines += _resolution_lines(data["resolution"])
    return "\n".join(lines)


# ---------- the built-in summary (no Azure AI) ----------

SUMMARY_TOPICS, SUMMARY_FINDINGS = 3, 3
RESTATED_FINDINGS = ("volume", "busiest_day")  # the summary's own lines already say these
HOURS_PER_DAY = 24


def _day_text(key: str) -> str:
    """'2026-09-28' -> 'Mon 28 Sep'."""
    d = date.fromisoformat(key)
    return f"{WEEKDAYS[d.weekday()][:3]} {fmt_day(d, False)}"


def _versus(period: dict, cut: date | None) -> str:
    if period["compare"] == "yoy":
        base = "the same period last year"
    elif period["days"] < WEEK_DAYS:
        return "the same days last week"
    else:
        base = "the previous week" if period["days"] == WEEK_DAYS else "the previous period"
    return f"the same days of {base}" if cut else base


def _change_text(data: dict, cut: date | None) -> str:
    totals, period = data["totals"], data["period"]
    change, before = totals["delta_pct"]["total"], totals["prev"]
    if before is None:
        return ", so there is no fair comparison" if cut and period["compare"] != "none" else ""
    now = totals["compared"]
    # tickets after the cut day (another dataset runs later) are in the total, not the change
    counts = f"{now:,} vs {before['total']:,}" if now != totals["total"] else f"{before['total']:,}"
    versus = f"{_versus(period, cut)} ({counts})"
    if change is None:  # too few tickets for a fair %
        return f", against {versus}"
    direction = "up" if change > 0 else "down" if change < 0 else "level"
    size = f" {pct_text(abs(change))}" if change else ""
    return f", {direction}{size} on {versus}"


def _headline(data: dict, cut: date | None) -> str:
    period, totals = data["period"], data["totals"]
    total = totals["total"]
    head = f"**{period['label']}**: {total:,} ticket{'s' if total != 1 else ''}"
    if cut:
        through = (f"the data runs through {_day_text(cut.isoformat())}"
                   if cut.isoformat() >= period["date_from"] else "no complete day is uploaded yet")
        head += f" so far ({through})"
    head += _change_text(data, cut)
    mix = (f" Issues {pct_text(100 * totals['issues'] / total)}, "
           f"enquiries {pct_text(100 * totals['enquiries'] / total)}.") if total else ""
    return head + "." + mix


def _hidden_text(totals: dict) -> str | None:
    """totals.hidden: left out of every figure; else context tickets the total includes."""
    hidden, context = totals["hidden"], totals["by_class"]["context"]
    count = hidden or context
    if not count:
        return None
    one = count == 1
    noun = ("monitoring alert or facilities ticket" if one
            else "monitoring alerts and facilities tickets")
    if hidden:
        return f"{count:,} {noun} {'is' if one else 'are'} left out."
    return f"Includes {count:,} {noun}."


def _peak_text(data: dict) -> str | None:
    series = data["series"]
    top = max(series, key=lambda p: p["total"], default=None)  # first of equals = earliest
    if len(series) < 2 or not top["total"]:
        return None
    grain = data["period"]["granularity"]
    when = _day_text(top["key"]) if grain == "day" else (
        f"week of {top['label']}" if grain == "week" else top["label"])
    return f"Busiest {grain}: {when}, {top['total']:,} tickets"


def _hours_text(hours: float) -> str:
    if hours < 2 * HOURS_PER_DAY:
        return f"{hours:g} h"
    return f"{hours / HOURS_PER_DAY:.1f} days"


def _summary_bullets(data: dict) -> list[str]:
    topics = data["topics"][:SUMMARY_TOPICS]
    resolution = data["resolution"]
    bullets = [_peak_text(data)]
    if topics:
        bullets.append("Top topics: " + ", ".join(f"{r['label']} {r['count']:,}" for r in topics))
    if resolution:
        bullets.append(f"Median time to resolve {_hours_text(resolution['median_hours'])}, "
                       f"{pct_text(resolution['within']['1d'])} within a day")
    return [f"- {b}" for b in bullets if b]


def local_summary(data: dict, cut: date | None) -> str:
    """A short, readable summary of the Insight for the built-in analyser: the headline,
    three facts and the findings the page leads with, never a dump of every number."""
    hidden = _hidden_text(data["totals"])
    lines = [_headline(data, cut) + (f" {hidden}" if hidden else ""), "", *_summary_bullets(data)]
    worth = [f for f in data["findings"] if f["kind"] not in RESTATED_FINDINGS]
    if worth:
        lines += ["", "Worth a look:"]
        lines += [f"- {f['text']}" for f in worth[:SUMMARY_FINDINGS]]
    return "\n".join(lines)


def _narrate(digest: str, summary: str, source: str) -> tuple[str, str]:
    """(text, name of the provider that actually wrote it). The AI writes from the digest;
    the built-in analyser shows the short summary instead."""
    provider = ai_provider.get_provider()
    local = ai_provider.LocalProvider()
    if provider.name == local.name:
        return local.analyse_tickets(summary, source), local.name
    try:
        return provider.analyse_tickets(digest, source), provider.name
    except Exception as exc:
        # AI hiccup: fall back to the deterministic summary rather than 500. No traceback: the
        # client library's message can quote the key.
        logger.warning("AI ticket analysis failed (%s: %s); using the local summary",
                       provider.name, openai_api.reason(exc))
        return local.analyse_tickets(summary, source), local.name


@router.post("/analyse")
def analyse(
    p: InsightParams = Depends(insight_params),
    filters: TicketFilters = Depends(ticket_filters),
    user: User = Depends(tickets_edit),
    db: Session = Depends(get_db),
) -> dict:
    data, cut = _insight(db, p, filters)
    if not data["totals"]["total"]:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "No tickets in this range to analyse. Choose another period")
    digest = build_digest(data, p.scope, cut)
    text, provider = _narrate(digest, local_summary(data, cut), source_name(p.scope))
    return ok({
        "analysis": text,
        "provider": provider,
        # naive local wall clock, like every datetime in the contract (models.ts)
        "generated_at": clock.now().replace(tzinfo=None).isoformat(timespec="seconds"),
    })


# ---------- startup cache warm-up ----------


def _default_periods(today: date) -> list[tuple[date, date, str]]:
    """The periods the UI opens on: last Mon–Sun week (Brief) and the last 12 whole months (Trends)."""
    monday = today - timedelta(days=today.weekday())
    first = today.replace(day=1)
    return [
        (monday - timedelta(days=7), monday - timedelta(days=1), "prev"),
        (date(first.year - 1, first.month, 1), first - timedelta(days=1), "yoy"),
    ]


def _presented_periods(today: date) -> list[tuple[date, date, str]]:
    """What management is shown from Trends: year and financial year to date (period.ts presets)."""
    month = clock.fy_start_month()
    fy = date(today.year if today.month >= month else today.year - 1, month, 1)
    jan = date(today.year, 1, 1)
    return [(jan, today, "prev"), (jan, today, "yoy"), (fy, today, "prev")]


def warm_cache() -> None:
    """Precompute the opening views after startup (reads only — safe beside SQLite writers)."""
    import app.db as db_module
    from app.routes.tickets import _facets, _sources

    try:
        with db_module.SessionLocal() as db:
            _sources(db)  # caches its scan, whatever the day
            today = clock.today()
            for lo, hi, cmp in _default_periods(today):
                for scope in ("", "interaction", "incident"):
                    cached_insight(db, scope, lo, hi, cmp)
                for noise in NOISES:  # the key /facets builds
                    cached(("facets", "", lo.isoformat(), hi.isoformat(), noise),
                           lambda: _facets(db, "", lo.isoformat(), hi.isoformat(), noise))
            for lo, hi, cmp in _default_periods(today)[1:] + _presented_periods(today):
                cached_insight(db, "", lo, hi, cmp)
                cached_insight(db, "interaction", lo, hi, "none", "show")  # Trends' walk-up split
    except Exception:  # noqa: BLE001 - warm-up is best effort
        logging.getLogger(__name__).exception("ticket cache warm-up failed")
