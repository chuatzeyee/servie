"""Excluded topics: ticket topics that are not IT demand (a booking to change a
laptop, say), which 'Hide alerts' leaves out of every figure as it does monitoring alerts.
Everyone with tickets: view reads the list; tickets: manage changes it."""

from typing import Annotated

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field, StringConstraints
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app import pack
from app.access import Level, require_access
from app.audit import log_action
from app.db import get_db
from app.envelope import ok
from app.models import AppMeta, TicketExclusion, User
from app.limiter import limiter
from collections import Counter

from app.models import TicketRow
from app.ticket_cache import bump, cached
from app.ticket_store import parse_day, scoped_select
from app.ticket_taxonomy import EXCLUDED_TOPICS, context_topics

router = APIRouter(prefix="/api/tickets/exclusions", tags=["tickets"])

tickets_view = require_access("tickets", Level.view)
tickets_manage = require_access("tickets", Level.manage)

MAX_EXCLUSIONS = 50
Topic = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=160)]


class ExclusionsIn(BaseModel):
    topics: list[Topic] = Field(max_length=MAX_EXCLUSIONS)


SEEDED_KEY = "ticket_exclusions_seeded"


def seed_exclusions(db: Session) -> None:
    """Once ever: exclude the pack's EXCLUDED_AT_FIRST, unless a list was already chosen. After that the
    list is whatever managers make it, so a default they untick stays unticked."""
    if db.get(AppMeta, SEEDED_KEY) is not None:
        return
    if db.scalar(select(TicketExclusion.topic).limit(1)) is None:
        db.add_all(TicketExclusion(topic=t) for t in pack.value("EXCLUDED_AT_FIRST"))
    db.add(AppMeta(key=SEEDED_KEY, value="1"))
    db.commit()


def load_exclusions(db: Session) -> None:
    """Bring the process-wide set in step with the table (startup, and after each change)."""
    topics = set(db.scalars(select(TicketExclusion.topic)))
    EXCLUDED_TOPICS.clear()
    EXCLUDED_TOPICS.update(topics)


@router.get("")
@limiter.limit("60/minute")
def list_exclusions(request: Request, user: User = Depends(tickets_view), db: Session = Depends(get_db)) -> dict:
    return ok(sorted(db.scalars(select(TicketExclusion.topic))))


def _topic_counts(db: Session, scope: str, date_from: str, date_to: str) -> list[tuple[str, int]]:
    """Tickets per topic in the period, biggest first, without the alert and facilities topics
    (hidden anyway): one column, so far lighter than /facets."""
    stmt = scoped_select(scope, parse_day(date_from, "date_from"), parse_day(date_to, "date_to"))
    context = context_topics()
    counts = Counter(t for (t,) in db.execute(stmt.with_only_columns(TicketRow.topic)) if t and t not in context)
    return sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))


@router.get("/topics")
@limiter.limit("60/minute")
def exclusion_topics(
    request: Request,
    scope: str = "",
    date_from: str = "",
    date_to: str = "",
    user: User = Depends(tickets_view),
    db: Session = Depends(get_db),
) -> dict:
    """The topics the picker offers: every topic of the period with its tickets and whether it is
    excluded, biggest first, then excluded topics without a ticket this period."""
    counts = cached(("exclusion-topics", scope, date_from, date_to), lambda: _topic_counts(db, scope, date_from, date_to))
    seen = {t for t, _ in counts}
    rows = [{"label": t, "count": n, "excluded": t in EXCLUDED_TOPICS} for t, n in counts]
    rows += [{"label": t, "count": 0, "excluded": True} for t in sorted(EXCLUDED_TOPICS - seen)]
    return ok(rows)


@router.put("")
@limiter.limit("30/minute")
def set_exclusions(
    request: Request, body: ExclusionsIn, user: User = Depends(tickets_manage), db: Session = Depends(get_db)
) -> dict:
    """Replaces the list; every cached figure is recomputed, as after an upload."""
    topics = sorted(set(body.topics))
    db.execute(delete(TicketExclusion))
    db.add_all(TicketExclusion(topic=t, created_by_id=user.id) for t in topics)
    log_action(db, user.id, "set_ticket_exclusions", "ticket_exclusions", None, {"topics": topics})
    db.commit()
    load_exclusions(db)
    bump()
    return ok(topics)
