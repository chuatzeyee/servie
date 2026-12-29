"""Rebuilds the day-keyed caches just after midnight, so nobody waits for them.

The cached reads that use "today" (the Ticket Analyser's insights and app.optional's warm-ups)
expire when the organisation's date turns. Before this, the first person to sign in each morning
rebuilt them inside their own request, which takes minutes when the database is large or its disk is slow.
"""

from __future__ import annotations

import logging
from collections.abc import Callable
from datetime import date, datetime, timedelta, timezone

from app import clock

logger = logging.getLogger(__name__)
WARM_AFTER = timedelta(seconds=30)  # after midnight: the day has turned and nobody is working
RECHECK_SECONDS = 300  # how soon a time zone changed in Admin is followed


def _warm_day(now: datetime) -> date:
    """The local day whose rebuild is due by `now`. Subtracted in UTC, so that a clock going back at
    midnight does not return to the day before."""
    return (now.astimezone(timezone.utc) - WARM_AFTER).astimezone(clock.zone()).date()


def seconds_until(now: datetime) -> float:
    """Seconds from `now` (aware) to the next rebuild; a full day when one is due now. In UTC: a
    night when the clocks change is an hour shorter or longer."""
    target = clock.day_start(_warm_day(now) + timedelta(days=1)) + WARM_AFTER
    return (target - now).total_seconds()


def run_daily(
    job: Callable[[], None],
    wait: Callable[[float], bool],
    now: Callable[[], datetime] = clock.now,
) -> None:
    """Runs `job` every night, WARM_AFTER midnight, until `wait` (e.g. a stop event's wait) returns True.
    A failing night is logged and the next one still runs.

    It wakes every RECHECK_SECONDS and runs once the local day has moved on, so a time zone changed
    meanwhile counts: one that is a day ahead runs at once, one that is behind at its own midnight."""
    last = _warm_day(now())
    while not wait(min(seconds_until(now()), RECHECK_SECONDS)):
        day = _warm_day(now())
        if day > last:
            try:
                job()
            except Exception:  # noqa: BLE001 - one bad night must not end the nightly rebuild
                logger.exception("nightly cache rebuild failed")
        last = day
