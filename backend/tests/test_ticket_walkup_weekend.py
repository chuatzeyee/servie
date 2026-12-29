"""The walk-up desk is closed on weekends: walk-ups through Friday account for Sat and Sun.

One rule (ticket_store.accounted_through) judges coverage everywhere: /sources
(missing_since, stale_days), /insight (period.partial, series partial, stale finding),
and the R4 digest reminder. `data_through` / `last` stay the raw last opened day.
"""

import io
from datetime import date, datetime
from zoneinfo import ZoneInfo

import openpyxl
import pytest
from sqlalchemy import select

from app.automations import digest_reminder
from app.models import Notification, NotificationKind, Role, TicketGapAck
from app.routes.tickets import _dated, _source_dataset
from app.ticket_insights import build_insight
from app.ticket_store import TicketFilters, accounted_through
from tests.conftest import make_user
from tests.ticket_fixtures import _make_xlsx, upload

pytestmark = pytest.mark.usefixtures("_plus_eight_from_april")  # its dates and hours are written for them
LOCAL = ZoneInfo("Asia/Manila")
MONDAY_0030 = datetime(2026, 9, 28, 0, 30, tzinfo=LOCAL)  # Week 40; last week is 21–27 Sep
READY = "Week 39 ticket digest is ready to review and send"
MISSING = "Week 39 digest: last week's exports aren't uploaded yet"


def _walkups(*days: str) -> io.BytesIO:
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.append(["Number", "Opened", "Short description", "Opened for", "State", "Type",
               "Assigned to", "Location", "Assignment group"])
    for i, day in enumerate(days):
        ws.append([f"IMS{i:03}", f"{day} 09:00:00", "Security key blocked", "Alice Tan",
                   "Closed Complete", "Walk-up", "Xavier", "Main office Level 5", ""])
    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return buf


def _incident(number: str, opened: str) -> list[str]:
    return [number, opened, "Ann", "HR", "IT Systems", "", "", "Printer jammed", "Closed",
            "IT", ""]


def _source(db, dataset: str, today: date) -> dict:
    acks = db.scalars(select(TicketGapAck)).all()
    return _dated(_source_dataset(db, dataset, acks, None), today)


@pytest.mark.parametrize(("dataset", "last", "expected"), [
    ("interaction", date(2026, 9, 25), date(2026, 9, 27)),  # Fri → Sun
    ("interaction", date(2026, 9, 26), date(2026, 9, 27)),  # stray Sat → Sun
    ("interaction", date(2026, 9, 27), date(2026, 9, 27)),  # Sun stays
    ("interaction", date(2026, 9, 24), date(2026, 9, 24)),  # Thu: Friday is a working day
    ("incident", date(2026, 9, 25), date(2026, 9, 25)),  # alerts run 24/7
    ("interaction", None, None),
])
def test_accounted_through(dataset, last, expected):
    assert accounted_through(dataset, last) == expected


def test_sources_treat_walkups_through_friday_as_current(client, db_session, engineer_headers):
    upload(client, engineer_headers, "walkups.xlsx", _walkups("24/09/2026", "25/09/2026"))
    upload(client, engineer_headers, "inc.xlsx",
           _make_xlsx([_incident("INC1", "25/09/2026 09:00:00")]))
    monday = date(2026, 9, 28)
    walk = _source(db_session, "interaction", monday)
    assert walk["last"] == "2026-09-25"  # raw, unchanged
    assert walk["missing_since"] is None and walk["stale_days"] == 1
    inc = _source(db_session, "incident", monday)
    assert inc["missing_since"] == "2026-09-26" and inc["stale_days"] == 3
    # a week later the walk-ups are behind from the Monday, not the closed Saturday
    later = _source(db_session, "interaction", date(2026, 10, 5))
    assert later["missing_since"] == "2026-09-28" and later["stale_days"] == 8


def test_sources_never_assume_a_missing_friday(client, db_session, engineer_headers):
    upload(client, engineer_headers, "walkups.xlsx", _walkups("24/09/2026"))
    walk = _source(db_session, "interaction", date(2026, 9, 28))
    assert walk["missing_since"] == "2026-09-25" and walk["stale_days"] == 4


def test_insight_week_is_whole_when_walkups_end_friday(client, db_session, engineer_headers):
    upload(client, engineer_headers, "walkups.xlsx",
           _walkups(*(f"{d}/09/2026" for d in range(14, 26) if d not in (19, 20))))
    data = build_insight(db_session, "interaction", date(2026, 9, 21), date(2026, 9, 27),
                         "prev", "hide", TicketFilters(), today=date(2026, 9, 29))
    assert data["period"]["data_through"]["interaction"] == "2026-09-25"
    assert data["period"]["partial"] is False
    assert not any(p["partial"] for p in data["series"])
    assert all(f["kind"] != "stale" for f in data["findings"])


def _digest_texts(db) -> list[str]:
    stmt = select(Notification.text).where(Notification.kind == NotificationKind.ticket_digest)
    return list(db.scalars(stmt))


@pytest.mark.parametrize(("walkup_last", "text"), [
    ("25/09/2026", READY),  # Friday covers the closed weekend
    ("24/09/2026", MISSING),  # Friday's walk-ups are missing
])
def test_digest_reminder_judges_walkups_by_the_same_rule(
    client, db_session, engineer_headers, walkup_last, text,
):
    make_user(db_session, "mgr@example.com", role=Role.manager)
    upload(client, engineer_headers, "inc.xlsx",
           _make_xlsx([_incident("INC1", "27/09/2026 22:00:00")]))
    upload(client, engineer_headers, "walkups.xlsx", _walkups(walkup_last))
    assert digest_reminder(db_session, MONDAY_0030) == 1
    db_session.commit()
    assert _digest_texts(db_session) == [text]
