"""Ticket Analyser period math: labels, comparison windows,
granularity and chart buckets. Date arithmetic, no database access.

Weeks run Monday to Sunday; spans are inclusive local days (app.clock).
"""

from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
from decimal import ROUND_HALF_UP, Decimal
from typing import NamedTuple
from zoneinfo import ZoneInfo

from app import clock

Span = tuple[date, date]  # inclusive local days

MONTHS = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")
WEEKDAYS = ("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")
DAY_MAX_DAYS, WEEK_MAX_DAYS = 31, 183  # granularity thresholds
WEEK_DAYS = 7  # shorter periods compare with the same weekdays one week earlier
YOY_SHIFT_MAX_DAYS, YOY_SHIFT = 92, timedelta(days=364)  # 364 keeps weekdays aligned


def monday(d: date) -> date:
    return d - timedelta(days=d.weekday())


def span_days(span: Span) -> int:
    return (span[1] - span[0]).days + 1


def round1(value: float) -> float:
    """The one rounding rule for every insight number: half up, one decimal (12.25 -> 12.3,
    where round() gives 12.2). repr() keeps the shortest decimal form of the float."""
    return float(Decimal(repr(value)).quantize(Decimal("0.1"), rounding=ROUND_HALF_UP))


def pct_text(value: float) -> str:
    """A percentage for text, like the UI's fmt1: '11.7%', '25%', '1,234.5%'."""
    text = f"{round1(value):,.1f}"
    return (text[:-2] if text.endswith(".0") else text) + "%"


def delta_pct(cur: int, prev: int | None) -> float | None:
    """Percent change, null when there is nothing to compare with: never a fake +100%."""
    return round1((cur - prev) * 100 / prev) if prev else None


def overlaps(a: Span, b: Span) -> bool:
    return a[0] <= b[1] and b[0] <= a[1]


def add_months(d: date, months: int) -> date:
    """First day of the month `months` away from d's month."""
    years, month = divmod(d.month - 1 + months, 12)
    return date(d.year + years, month + 1, 1)


def whole_months(span: Span) -> int:
    """Calendar months the span covers exactly, 0 when it is not month-aligned."""
    lo, hi = span
    if lo.day != 1 or (hi + timedelta(days=1)).day != 1:
        return 0
    return (hi.year - lo.year) * 12 + hi.month - lo.month + 1


def is_single_week(span: Span) -> bool:
    return span[0].weekday() == 0 and span_days(span) == 7


def local_day(stamp: datetime | None, zone: ZoneInfo | None = None) -> date | None:
    """Calendar day of a stored UTC timestamp (SQLite drops tzinfo: naive means UTC), in the
    organisation's zone unless another is given."""
    if stamp is None:
        return None
    aware = stamp if stamp.tzinfo else stamp.replace(tzinfo=timezone.utc)
    return aware.astimezone(zone or clock.zone()).date()


def fmt_day(d: date, with_year: bool = True) -> str:
    """'13 Jul 2026', or '13 Jul' without the year."""
    return f"{d.day} {MONTHS[d.month - 1]}" + (f" {d.year}" if with_year else "")


def short_span(span: Span) -> str:
    """'13 Jul', '13-14 Jul' or '30 Jun to 1 Jul' (no year)."""
    a, b = span
    if a == b:
        return fmt_day(a, False)
    if a.month == b.month:
        return f"{a.day}-{fmt_day(b, False)}"
    return f"{fmt_day(a, False)} to {fmt_day(b, False)}"


def _span_text(a: date, b: date) -> str:
    if (a.year, a.month) == (b.year, b.month):
        days = f"{a.day}" if a.day == b.day else f"{a.day}-{b.day}"
        return f"{days} {MONTHS[a.month - 1]} {a.year}"
    return f"{fmt_day(a, a.year != b.year)} to {fmt_day(b)}"


def period_label(date_from: date | None, date_to: date | None) -> str:
    """Same wording as the frontend rangeLabel: 'Week 28, 6-12 Jul 2026' | 'Jul 2026' |
    'Jan to Jul 2026' | 'Oct 2025 to Sep 2026' | '3 Jan to 31 Jul 2026' | 'All time'."""
    if not date_from and not date_to:
        return "All time"
    if not date_from:
        return f"Until {fmt_day(date_to)}"
    if not date_to:
        return f"From {fmt_day(date_from)}"
    span = (date_from, date_to)
    if is_single_week(span):
        return f"Week {date_from.isocalendar()[1]}, {_span_text(date_from, date_to)}"
    months = whole_months(span)
    if months == 1:
        return f"{MONTHS[date_from.month - 1]} {date_from.year}"
    if months > 1:
        start = MONTHS[date_from.month - 1] + (
            f" {date_from.year}" if date_from.year != date_to.year else "")
        return f"{start} to {MONTHS[date_to.month - 1]} {date_to.year}"
    return _span_text(date_from, date_to)


FY_MIN_MONTHS = 3  # an FY to date compares as one once past its first quarter


def _year_back(d: date) -> date:
    try:
        return d.replace(year=d.year - 1)
    except ValueError:  # 29 Feb
        return d.replace(year=d.year - 1, day=28)


def comparison(span: Span, compare: str) -> Span | None:
    """prev: the preceding window of equal length (whole calendar months compare
    with the same number of preceding months; a period from the start of a financial year past
    its first quarter and within it, an FY or FY to date, with the previous FY to the same date;
    periods shorter than a week compare with the same weekdays one week earlier, never weekdays
    with a weekend); yoy: -364 days up to 92 days, else -1 calendar year; none: None."""
    if compare == "none":
        return None
    lo, hi = span
    if compare == "yoy":
        if span_days(span) <= YOY_SHIFT_MAX_DAYS:
            return lo - YOY_SHIFT, hi - YOY_SHIFT
        return _year_back(lo), _year_back(hi)
    if span_days(span) < WEEK_DAYS:
        week = timedelta(days=WEEK_DAYS)
        return lo - week, hi - week
    fy_start = lo.month == clock.fy_start_month() and lo.day == 1
    if fy_start and add_months(lo, FY_MIN_MONTHS) <= hi < lo.replace(year=lo.year + 1):
        # until then an FY to date has the same dates as a quarter or month and compares as one
        whole = hi == lo.replace(year=lo.year + 1) - timedelta(days=1)  # its end may be 29 February
        return _year_back(lo), lo - timedelta(days=1) if whole else _year_back(hi)
    months = whole_months(span)
    if months:
        return add_months(lo, -months), lo - timedelta(days=1)
    return lo - timedelta(days=span_days(span)), lo - timedelta(days=1)


def granularity(span: Span) -> str:
    days = span_days(span)
    return "day" if days <= DAY_MAX_DAYS else "week" if days <= WEEK_MAX_DAYS else "month"


class Bucket(NamedTuple):
    key: str  # 'YYYY-MM-DD' (day/week start) or 'YYYY-MM'
    label: str  # 'Mon 6' | '6 Jul' | 'Jul 2026' (never a two-digit year that reads as a day)
    start: date
    end: date


def _bucket_start(d: date, grain: str) -> date:
    if grain == "week":
        return monday(d)
    return d.replace(day=1) if grain == "month" else d


def _bucket(start: date, grain: str) -> Bucket:
    if grain == "month":
        end = add_months(start, 1) - timedelta(days=1)
        label = f"{MONTHS[start.month - 1]} {start.year}"
        return Bucket(f"{start.year:04d}-{start.month:02d}", label, start, end)
    if grain == "week":
        label = f"{start.day} {MONTHS[start.month - 1]}"
        return Bucket(start.isoformat(), label, start, start + timedelta(days=6))
    return Bucket(start.isoformat(), f"{WEEKDAYS[start.weekday()][:3]} {start.day}", start, start)


def buckets(span: Span, grain: str) -> list[Bucket]:
    """Every bucket touching the span, zero-fill ready (edge buckets may overhang it)."""
    out: list[Bucket] = []
    start = _bucket_start(span[0], grain)
    while start <= span[1]:
        out.append(_bucket(start, grain))
        start = out[-1].end + timedelta(days=1)
    return out


def bucket_index(d: date, origin: date, grain: str) -> int:
    """Position of day d among the buckets that start at `origin`."""
    if grain == "month":
        return (d.year - origin.year) * 12 + d.month - origin.month
    if grain == "week":
        return (monday(d) - origin).days // 7
    return (d - origin).days
