"""Leave board: voluntary self-reported Annual/Medical/Planned leave.

No approval flow — an entry is visible to the whole team the moment it is
reported. Users manage only their own entries (those who manage leave can
change anyone's).
Day counts exclude weekends; public holidays are not modelled.
"""

from __future__ import annotations

from datetime import date, timedelta

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app import clock
from app.access import Level, has, require_access, visible_user_ids
from app.audit import log_action
from app.db import get_db
from app.envelope import ok
from app.models import DayPart, LeaveEntry, User
from app.schemas import LeaveIn, LeaveOut

router = APIRouter(prefix="/api/leave", tags=["leave"])

leave_view = require_access("leave", Level.view)
leave_edit = require_access("leave", Level.edit)

MAX_RANGE_DAYS = 62  # one entry spanning more than ~2 months is almost surely a typo


def weekdays_between(start: date, end: date) -> int:
    """Count Mon-Fri days in [start, end] inclusive."""
    days = (end - start).days + 1
    full_weeks, rem = divmod(days, 7)
    count = full_weeks * 5
    d = start + timedelta(days=full_weeks * 7)
    while d <= end:
        if d.weekday() < 5:
            count += 1
        d += timedelta(days=1)
    return count


def entry_days(e: LeaveEntry) -> float:
    if e.day_part != DayPart.full:
        # validated to be a single day; weekend half-day counts 0
        return 0.5 if e.start_date.weekday() < 5 else 0.0
    return float(weekdays_between(e.start_date, e.end_date))


def _serialize(e: LeaveEntry) -> dict:
    data = LeaveOut.model_validate(e).model_dump()
    data["days"] = entry_days(e)
    return data


def _own_or_manager(db: Session, entry: LeaveEntry, user: User) -> None:
    if entry.user_id == user.id:
        return
    ids = visible_user_ids(db, user, "leave")
    visible = ids is None or entry.user_id in ids
    if not (has(db, user, "leave", Level.manage) and visible):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "You can only manage your own leave")


def _find_conflict(
    db: Session, user_id: int, body: LeaveIn, exclude_id: int | None = None
) -> LeaveEntry | None:
    stmt = select(LeaveEntry).where(
        LeaveEntry.user_id == user_id,
        LeaveEntry.start_date <= body.end_date,
        LeaveEntry.end_date >= body.start_date,
    )
    if exclude_id is not None:
        stmt = stmt.where(LeaveEntry.id != exclude_id)
    for e in db.scalars(stmt).all():
        complementary_half_days = (
            e.start_date == e.end_date == body.start_date == body.end_date
            and {e.day_part, body.day_part} == {DayPart.am, DayPart.pm}
        )
        if not complementary_half_days:
            return e
    return None


@router.get("")
def list_leave(
    date_from: date | None = None,
    date_to: date | None = None,
    user_id: int | None = None,
    user: User = Depends(leave_view),
    db: Session = Depends(get_db),
):
    stmt = select(LeaveEntry).options(selectinload(LeaveEntry.user))
    visible_ids = visible_user_ids(db, user, "leave")
    if visible_ids is not None:
        stmt = stmt.where(LeaveEntry.user_id.in_(visible_ids))
    if date_from:
        stmt = stmt.where(LeaveEntry.end_date >= date_from)
    if date_to:
        stmt = stmt.where(LeaveEntry.start_date <= date_to)
    if user_id:
        stmt = stmt.where(LeaveEntry.user_id == user_id)
    entries = db.scalars(stmt.order_by(LeaveEntry.start_date, LeaveEntry.id)).all()
    return ok([_serialize(e) for e in entries])


@router.post("", status_code=status.HTTP_201_CREATED)
def report_leave(
    body: LeaveIn, user: User = Depends(leave_edit), db: Session = Depends(get_db)
):
    if (body.end_date - body.start_date).days + 1 > MAX_RANGE_DAYS:
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST, "One entry can cover two months at most. Split it into shorter ones"
        )
    overlap = _find_conflict(db, user.id, body)
    if overlap:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            f"This overlaps your {overlap.leave_type.value} leave "
            f"({overlap.start_date} to {overlap.end_date}). Choose other dates",
        )
    entry = LeaveEntry(user_id=user.id, **body.model_dump())
    db.add(entry)
    db.flush()
    log_action(db, user.id, "report_leave", "leave", entry.id, {"type": body.leave_type.value})
    db.commit()
    db.refresh(entry)
    return ok(_serialize(entry))


@router.put("/{entry_id}")
def update_leave(
    entry_id: int,
    body: LeaveIn,
    user: User = Depends(leave_edit),
    db: Session = Depends(get_db),
):
    entry = db.get(LeaveEntry, entry_id)
    if entry is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Leave entry not found")
    if entry.user_id != user.id:
        # leave managers may delete anything, but only the owner edits their own leave
        raise HTTPException(status.HTTP_403_FORBIDDEN, "You can only edit your own leave")
    if (body.end_date - body.start_date).days + 1 > MAX_RANGE_DAYS:
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST, "One entry can cover two months at most. Split it into shorter ones"
        )
    overlap = _find_conflict(db, entry.user_id, body, exclude_id=entry.id)
    if overlap:
        raise HTTPException(status.HTTP_409_CONFLICT, "This overlaps another of your leave entries. Choose other dates")
    for field, value in body.model_dump().items():
        setattr(entry, field, value)
    log_action(db, user.id, "update_leave", "leave", entry.id)
    db.commit()
    db.refresh(entry)
    return ok(_serialize(entry))


@router.delete("/{entry_id}")
def delete_leave(
    entry_id: int, user: User = Depends(leave_edit), db: Session = Depends(get_db)
):
    entry = db.get(LeaveEntry, entry_id)
    if entry is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Leave entry not found")
    _own_or_manager(db, entry, user)
    log_action(db, user.id, "delete_leave", "leave", entry.id)
    db.delete(entry)
    db.commit()
    return ok()


@router.get("/summary")
def my_summary(
    year: int | None = Query(default=None, ge=1970, le=9999),
    user: User = Depends(leave_view),
    db: Session = Depends(get_db),
):
    """Days taken per leave type for the year (weekdays only)."""
    y = year if year is not None else clock.today().year
    entries = db.scalars(
        select(LeaveEntry).where(
            LeaveEntry.user_id == user.id,
            LeaveEntry.start_date <= date(y, 12, 31),
            LeaveEntry.end_date >= date(y, 1, 1),
        )
    ).all()
    totals: dict[str, float] = {"annual": 0.0, "medical": 0.0, "planned": 0.0}
    for e in entries:
        # clamp to the year so a Dec→Jan entry only counts its in-year days
        start = max(e.start_date, date(y, 1, 1))
        end = min(e.end_date, date(y, 12, 31))
        if e.day_part != DayPart.full:
            totals[e.leave_type.value] += entry_days(e)
        else:
            totals[e.leave_type.value] += float(weekdays_between(start, end))
    return ok({"year": y, "totals": totals})


@router.get("/board")
def board(
    month: str | None = None,
    user: User = Depends(leave_view),
    db: Session = Depends(get_db),
):
    """Everything the leave page needs in one call: today, this week, the month grid."""
    today = clock.today()
    if month:
        try:
            y, m = (int(x) for x in month.split("-"))
            first = date(y, m, 1)
        except (ValueError, TypeError):
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "month must be YYYY-MM")
    else:
        first = today.replace(day=1)
    last = (first.replace(day=28) + timedelta(days=7)).replace(day=1) - timedelta(days=1)

    # the frontend renders a Monday-start 6-week grid, so include the lead/trail
    # days of adjacent months that appear as dimmed cells
    grid_start = first - timedelta(days=first.weekday())
    grid_end = grid_start + timedelta(days=41)

    week_start = today - timedelta(days=today.weekday())
    week_end = week_start + timedelta(days=6)
    lo, hi = min(grid_start, week_start), max(grid_end, week_end)

    entries_stmt = (
        select(LeaveEntry)
        .options(selectinload(LeaveEntry.user))
        .where(LeaveEntry.start_date <= hi, LeaveEntry.end_date >= lo)
        .order_by(LeaveEntry.start_date, LeaveEntry.id)
    )
    visible_ids = visible_user_ids(db, user, "leave")
    if visible_ids is not None:
        entries_stmt = entries_stmt.where(LeaveEntry.user_id.in_(visible_ids))
    entries = db.scalars(entries_stmt).all()

    def covers(e: LeaveEntry, d: date) -> bool:
        return e.start_date <= d <= e.end_date

    out_today = [_serialize(e) for e in entries if covers(e, today)]
    out_week = [
        _serialize(e)
        for e in entries
        if e.start_date <= week_end and e.end_date >= week_start
    ]
    month_entries = [
        _serialize(e) for e in entries if e.start_date <= grid_end and e.end_date >= grid_start
    ]
    return ok(
        {
            "month": first.strftime("%Y-%m"),
            "today": today.isoformat(),
            "out_today": out_today,
            "out_this_week": out_week,
            "entries": month_entries,
        }
    )
