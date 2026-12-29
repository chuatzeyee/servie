"""Dates in exports from any system: what a text can mean, and which of day and month comes first in
a whole file. 03/04/2026 alone never says, so it is reported, not guessed."""

from __future__ import annotations

import re
from collections.abc import Iterable, Mapping
from datetime import datetime
from typing import Any

from app import clock

ORDERS = ("dmy", "mdy", "iso")
KINDS = ("day_first", "month_first", "either", "clear", "unreadable")

_TIME = (
    r"(?:(?:\s*[T,]\s*|\s+)(?P<hour>\d{1,2}):(?P<minute>\d{2})(?::(?P<second>\d{2})(?:[.,]\d+)?)?"
    r"\s*(?P<half>[AaPp]\.?[Mm]\.?)?\s*(?P<zone>Z|UTC|GMT|[+-]\d{2}:?\d{2})?)?"
)
_YEAR_FIRST = re.compile(r"(?P<y>\d{4})(?P<sep>[/.-])(?P<m>\d{1,2})(?P=sep)(?P<d>\d{1,2})" + _TIME)
# two figures for the year only after / or ., since 26-12-25 may also begin with it
_YEAR_LAST = re.compile(r"(?P<a>\d{1,2})(?:(?P<sep>[/.])(?P<b>\d{1,2})(?P=sep)(?P<y>\d{4}|\d{2})|-(?P<b2>\d{1,2})-(?P<y2>\d{4}))" + _TIME)
_DAY_NAME = r"(?:[A-Za-z]{3,9},?\s+)?"
_NAMED = (
    re.compile(_DAY_NAME + r"(?P<d>\d{1,2})[\s/.-]+(?P<name>[A-Za-z]{3,9})\.?,?[\s/.-]+(?P<y>\d{4}|\d{2})" + _TIME),
    re.compile(_DAY_NAME + r"(?P<name>[A-Za-z]{3,9})\.?\s+(?P<d>\d{1,2}),?\s+(?P<y>\d{4})" + _TIME),
)
_MONTHS = ("january", "february", "march", "april", "may", "june", "july", "august", "september", "october",
           "november", "december")
MAX_TEXT = 60  # longer is not a date
FIRST_YEAR = 1970


def _build(match: re.Match, year: str, month: int, day: str) -> datetime | None:
    hour = int(match["hour"] or 0)
    if match["half"]:
        if not 1 <= hour <= 12:
            return None
        hour = hour % 12 + (12 if match["half"][0] in "Pp" else 0)
    zone = {"Z": "+0000", "UTC": "+0000", "GMT": "+0000"}.get(match["zone"], match["zone"])
    try:
        when = datetime(int(year) + (2000 if len(year) == 2 else 0), month, int(day), hour,
                        int(match["minute"] or 0), int(match["second"] or 0))
        if when.year < FIRST_YEAR:
            return None
        if not zone:
            return when
        offset = datetime.strptime(zone, "%z").tzinfo
        return when.replace(tzinfo=offset).astimezone(clock.zone()).replace(tzinfo=None)
    except (ValueError, OverflowError):
        return None


def _month(name: str) -> int | None:
    name = "sep" if name.lower() == "sept" else name.lower()
    return next((i for i, m in enumerate(_MONTHS, 1) if name in (m, m[:3])), None)


def read_date(value: Any) -> tuple[datetime | None, datetime | None]:
    """What a cell means with the day first, and with the month first. The same twice when it can
    only mean one thing, and neither when it is no date."""
    if isinstance(value, datetime):
        return value, value
    text = str(value).strip()
    if len(text) > MAX_TEXT:
        return None, None
    if m := _YEAR_FIRST.fullmatch(text):
        when = _build(m, m["y"], int(m["m"]), m["d"])
        return when, when
    if m := _YEAR_LAST.fullmatch(text):
        a, b, year = m["a"], m["b"] or m["b2"], m["y"] or m["y2"]
        return _build(m, year, int(b), a), _build(m, year, int(a), b)
    for pattern in _NAMED:
        m = pattern.fullmatch(text)
        if m and (month := _month(m["name"])):
            when = _build(m, m["y"], month, m["d"])
            return when, when
    return None, None


def kind(value: Any) -> str:
    """One of KINDS."""
    day_first, month_first = read_date(value)
    if day_first == month_first:
        return "clear" if day_first else "unreadable"
    if day_first and month_first:
        return "either"
    return "day_first" if day_first else "month_first"


def settle(columns: Iterable[Mapping[str, int]]) -> str:
    """The order all the date columns of a file bear out: dmy, mdy, iso (no order needed) or
    ambiguous (nothing tells, or some rows say one and some the other)."""
    columns = list(columns)
    day, month, either = (sum(c[k] for c in columns) for k in ("day_first", "month_first", "either"))
    if day and month:
        return "ambiguous"
    if day or month:
        return "dmy" if day else "mdy"
    return "ambiguous" if either else "iso"


def cell(value: Any, order: str) -> Any:
    """The date for the importer. One it must report comes as a tuple, which it counts and does not
    try to read again (app.routes.tickets._parse_when)."""
    if value is None or not str(value).strip():
        return None
    when = read_date(value)[order == "mdy"]
    return when or (value,)
