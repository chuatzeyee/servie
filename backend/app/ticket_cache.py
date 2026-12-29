"""In-process cache for the heavy Ticket Analyser reads (insight, sources, facets, report).

Ticket data only changes on upload, delete, rule edits, reclassify, AI classify and
gap acknowledgements. Any session commit that touched a ticket table bumps the
version and empties the cache, so readers never see stale numbers. Entries that use
"today" are also keyed by the local day (app.daily_warm rebuilds them just after
midnight), and every entry by the time zone and the financial year's first month, which Admin
can change; callers asking for an entry being computed wait for it instead of
computing it again.

Limit: with several server processes each keeps its own copy and a write only clears its own; move the version
into the DB (app_meta) if the app is ever scaled out.
"""

from __future__ import annotations

import threading
from collections.abc import Callable, Hashable
from typing import Any, TypeVar

from sqlalchemy import event
from sqlalchemy.orm import Session

from app import clock
from app.models import SurveyResult, TicketBackfill, TicketBatch, TicketGapAck, TicketRow, TicketRule
from app.org_profile import get_profile

T = TypeVar("T")
TRACKED = (TicketRow, TicketRule, TicketBatch, TicketGapAck, SurveyResult, TicketBackfill)
TRACKED_TABLES = frozenset(m.__tablename__ for m in TRACKED)
MAX_ENTRIES = 256

_lock = threading.Lock()
_version = 0
_entries: dict[tuple, Any] = {}
_computing: dict[tuple, threading.Event] = {}  # entries a caller is computing now


def _basis(daily: bool) -> tuple:
    """What a result depends on besides the ticket data."""
    org = get_profile()
    return org.timezone, org.fy_start_month, clock.today() if daily else None


REWARM_SECONDS = 30  # after the last write: a Send to SVCLand click uploads a file every few seconds
_rewarm: Callable[[], None] | None = None
_timer: threading.Timer | None = None


def rewarm_after_writes(warm: Callable[[], None]) -> None:
    """Recompute the opening views REWARM_SECONDS after the last ticket write, so the first
    person to open Trends after an upload does not wait for a year of data."""
    global _rewarm
    _rewarm = warm


def bump() -> None:
    global _version, _timer
    with _lock:
        _version += 1
        _entries.clear()
        if _rewarm is not None:
            if _timer is not None:
                _timer.cancel()
            _timer = threading.Timer(REWARM_SECONDS, _rewarm)
            _timer.daemon = True
            _timer.start()


def cached(key: Hashable, compute: Callable[[], T], *, daily: bool = True) -> T:
    """Return compute() memoised per data version and, unless `daily` is False (the result
    never uses 'today'), per local day.

    One caller computes an entry; others asking meanwhile wait for it, then read it (or, if
    that compute failed or a write made it stale, compute it themselves). Least recently used
    entries leave first when full, so a run of one-off reads never pushes out the heavy
    insights still being read."""
    while True:
        version = _version
        basis = _basis(daily)
        full = (version, basis, key)
        with _lock:
            if full in _entries:
                _entries[full] = _entries.pop(full)  # now the most recently used
                return _entries[full]
            running = _computing.get(full)
            if running is None:
                mine = _computing[full] = threading.Event()
        if running is None:
            break
        running.wait()
    try:
        value = compute()
        unchanged = basis == _basis(daily)
        with _lock:
            # a write or a change in Admin landed mid-compute: don't cache the stale value
            if version == _version and unchanged:
                while len(_entries) >= MAX_ENTRIES:
                    del _entries[next(iter(_entries))]
                _entries[full] = value
        return value
    finally:
        with _lock:
            _computing.pop(full, None)
        mine.set()


@event.listens_for(Session, "after_flush")
def _mark_orm_writes(session: Session, _ctx: Any) -> None:
    if any(isinstance(o, TRACKED) for o in (*session.new, *session.dirty, *session.deleted)):
        session.info["ticket_dirty"] = True


@event.listens_for(Session, "do_orm_execute")
def _mark_bulk_writes(state: Any) -> None:
    if state.is_update or state.is_delete or state.is_insert:
        tables = {t.name for t in getattr(state.statement, "_from_objects", []) if hasattr(t, "name")}
        table = getattr(state.statement, "table", None)
        if table is not None:
            tables.add(getattr(table, "name", ""))
        if tables & TRACKED_TABLES:
            state.session.info["ticket_dirty"] = True


@event.listens_for(Session, "after_commit")
def _bump_on_commit(session: Session) -> None:
    if session.info.pop("ticket_dirty", False):
        bump()


@event.listens_for(Session, "after_rollback")
def _forget_on_rollback(session: Session) -> None:
    session.info.pop("ticket_dirty", None)
