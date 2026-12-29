"""The organisation's own clock and year: its time zone and the month its financial year starts.

Read from the profile (app.org_profile) at each call, never at import: Admin can change both.
Ticket times are stored as naive local times, so "today" for them is today in this zone.
"""
from __future__ import annotations

from datetime import date, datetime, time, timezone
from zoneinfo import ZoneInfo

from app.org_profile import get_profile


def zone() -> ZoneInfo:
    return ZoneInfo(get_profile().timezone)


def zone_name() -> str:
    """For text: "New York time" for America/New_York, and "UTC" as it is."""
    key = get_profile().timezone
    if "/" not in key or key.startswith("Etc/"):
        return key
    return key.rsplit("/", 1)[1].replace("_", " ") + " time"


def now() -> datetime:
    return datetime.now(zone())


def today() -> date:
    return now().date()


def day_start(day: date) -> datetime:
    """Midnight at the start of `day`, in UTC as timestamps are stored."""
    return datetime.combine(day, time.min, zone()).astimezone(timezone.utc)


def fy_start_month() -> int:
    return get_profile().fy_start_month
