"""The organisation's own clock and year (app.clock), and everything that follows them."""

from datetime import date, datetime, timedelta, timezone

import pytest

from app import clock
from app.automations import sweep
from app.chat_stats import stats_brief
from app.daily_warm import RECHECK_SECONDS, run_daily, seconds_until
from app.models import AuditLog, KeyIssue, Notification, NotificationKind, Task, WarehouseKey
from app.routes import ticket_insight
from app.ticket_cache import cached
from app.ticket_periods import comparison, local_day
from tests.conftest import make_user


def utc(*parts) -> datetime:
    return datetime(*parts, tzinfo=timezone.utc)


# ---------- today ----------


@pytest.mark.parametrize("zone, instant, today", [
    ("Asia/Manila", utc(2026, 6, 30, 23, 30), date(2026, 7, 1)),
    ("America/New_York", utc(2026, 6, 30, 23, 30), date(2026, 6, 30)),
    # either side of midnight
    ("Asia/Manila", utc(2026, 6, 30, 15, 59, 59), date(2026, 6, 30)),
    ("Asia/Manila", utc(2026, 6, 30, 16, 0, 0), date(2026, 7, 1)),
    ("America/New_York", utc(2026, 7, 1, 3, 59, 59), date(2026, 6, 30)),
    ("America/New_York", utc(2026, 7, 1, 4, 0, 0), date(2026, 7, 1)),
    # London is an hour ahead of UTC only in summer
    ("Europe/London", utc(2026, 7, 1, 23, 30), date(2026, 7, 2)),
    ("Europe/London", utc(2026, 12, 1, 23, 30), date(2026, 12, 1)),
    # December to January, and 29 February
    ("Asia/Manila", utc(2026, 12, 31, 16, 0), date(2027, 1, 1)),
    ("Asia/Manila", utc(2028, 2, 28, 16, 0), date(2028, 2, 29)),
])
def test_today_is_the_organisations_own(set_profile, freeze, zone, instant, today):
    set_profile(timezone=zone)
    freeze(instant)
    assert clock.today() == today
    assert clock.now() == instant and str(clock.now().tzinfo) == zone
    assert local_day(instant) == today
    assert local_day(instant.replace(tzinfo=None)) == today  # SQLite drops the zone


def test_a_change_in_admin_counts_at_once(client, admin_headers, freeze):
    freeze(utc(2026, 6, 30, 23, 30))
    assert (clock.today(), clock.fy_start_month()) == (date(2026, 6, 30), 1)
    saved = client.patch("/api/settings", json={"timezone": "Asia/Tokyo", "fy_start_month": 7}, headers=admin_headers)
    assert saved.status_code == 200
    assert (clock.today(), clock.fy_start_month()) == (date(2026, 7, 1), 7)


def test_a_day_starts_at_local_midnight(set_profile):
    set_profile(timezone="Europe/London")
    assert clock.day_start(date(2026, 3, 29)) == utc(2026, 3, 29)
    assert clock.day_start(date(2026, 3, 30)) == utc(2026, 3, 29, 23)


@pytest.mark.parametrize("zone, name", [
    ("Asia/Manila", "Manila time"), ("America/New_York", "New York time"),
    ("America/Argentina/Buenos_Aires", "Buenos Aires time"), ("UTC", "UTC"), ("Etc/GMT+8", "Etc/GMT+8"),
])
def test_the_chat_prompt_names_the_zone(set_profile, db_session, zone, name):
    set_profile(timezone=zone)
    assert f"Today is Tuesday 10 Nov 2026 ({name}). Weeks run" in stats_brief(db_session, date(2026, 11, 10))


# ---------- the nightly run ----------


@pytest.mark.parametrize("now, hours", [
    (utc(2026, 3, 28, 0, 0, 30), 24),
    (utc(2026, 3, 29, 0, 0, 30), 23),  # the clocks go forward that night
    (utc(2026, 10, 24, 23, 0, 30), 25),  # 25 October, 00:00:30: they go back
    (utc(2026, 10, 26, 0, 0, 30), 24),
])
def test_the_wait_counts_a_daylight_saving_change(set_profile, now, hours):
    set_profile(timezone="Europe/London")
    assert seconds_until(now) == hours * 3600


class Nights:
    """A clock that moves only while run_daily waits; `changes` are zones chosen at a time."""

    def __init__(self, start, end, set_profile, changes=()):
        self.now, self.end, self.changes, self.runs = start, end, list(changes), []
        self.set_profile = set_profile
        run_daily(self.job, wait=self.wait, now=lambda: self.now)

    def job(self):
        self.runs.append(self.now)
        self.now += timedelta(minutes=4)  # it takes minutes on a slow disk

    def wait(self, seconds):
        assert 0 < seconds <= RECHECK_SECONDS
        self.now += timedelta(seconds=seconds)
        while self.changes and self.changes[0][0] <= self.now:
            self.set_profile(timezone=self.changes.pop(0)[1])
        return self.now > self.end


@pytest.mark.parametrize("start, runs", [
    (utc(2026, 3, 28, 12), [utc(2026, 3, 29, 0, 0, 30), utc(2026, 3, 29, 23, 0, 30), utc(2026, 3, 30, 23, 0, 30)]),
    (utc(2026, 10, 24, 12), [utc(2026, 10, 24, 23, 0, 30), utc(2026, 10, 26, 0, 0, 30), utc(2026, 10, 27, 0, 0, 30)]),
])
def test_it_runs_once_a_night_across_both_london_changes(set_profile, start, runs):
    set_profile(timezone="Europe/London")
    assert Nights(start, start + timedelta(days=3), set_profile).runs == runs


@pytest.mark.parametrize("zone, start, runs", [
    # Beirut goes forward at midnight: there is no 00:00:30 that night
    ("Asia/Beirut", utc(2026, 3, 28, 12), [utc(2026, 3, 28, 22, 0, 30), utc(2026, 3, 29, 21, 0, 30)]),
    # the Azores go back from 01:00 to midnight: there are two
    ("Atlantic/Azores", utc(2026, 10, 24, 12), [utc(2026, 10, 25, 0, 0, 30), utc(2026, 10, 26, 1, 0, 30)]),
])
def test_a_clock_change_at_midnight_neither_repeats_nor_skips_a_night(set_profile, zone, start, runs):
    set_profile(timezone=zone)
    assert Nights(start, start + timedelta(days=2), set_profile).runs == runs


def test_it_follows_a_zone_changed_while_it_sleeps(set_profile):
    set_profile(timezone="Asia/Manila")
    # Manila's 14 November has run; New York, chosen at 10:00, starts its own 13 hours later
    nights = Nights(utc(2026, 11, 13, 12), utc(2026, 11, 15, 12), set_profile,
                    [(utc(2026, 11, 14, 2), "America/New_York")])
    assert nights.runs == [utc(2026, 11, 13, 16, 0, 30), utc(2026, 11, 14, 5, 0, 30), utc(2026, 11, 15, 5, 0, 30)]


def test_a_zone_where_the_next_day_has_begun_is_not_left_out(set_profile):
    set_profile(timezone="America/New_York")
    changed = utc(2026, 11, 13, 20)
    nights = Nights(utc(2026, 11, 13, 12), utc(2026, 11, 14, 20), set_profile, [(changed, "Asia/Manila")])
    first, second = nights.runs  # 14 November as soon as the change is seen, then the 15th
    assert changed <= first <= changed + timedelta(seconds=RECHECK_SECONDS)
    assert second == utc(2026, 11, 14, 16, 0, 30)


# ---------- the financial year ----------

APRIL_TO_OCTOBER = (date(2026, 4, 1), date(2026, 10, 15))


@pytest.mark.parametrize("month, span, prev", [
    (4, APRIL_TO_OCTOBER, (date(2025, 4, 1), date(2025, 10, 15))),
    # no financial year starts here: the 198 days before
    (1, APRIL_TO_OCTOBER, (date(2025, 9, 15), date(2026, 3, 31))),
    (1, (date(2026, 4, 1), date(2026, 9, 30)), (date(2025, 10, 1), date(2026, 3, 31))),
    # the year to date, past its first quarter or not
    (1, (date(2026, 1, 1), date(2026, 10, 15)), (date(2025, 1, 1), date(2025, 10, 15))),
    (1, (date(2026, 1, 1), date(2026, 4, 1)), (date(2025, 1, 1), date(2025, 4, 1))),
    (1, (date(2026, 1, 1), date(2026, 3, 31)), (date(2025, 10, 1), date(2025, 12, 31))),
    (4, (date(2026, 1, 1), date(2026, 10, 15)), (date(2025, 3, 19), date(2025, 12, 31))),
    # a year from December crosses the new year; 29 February compares with the 28th
    (12, (date(2026, 12, 1), date(2027, 3, 1)), (date(2025, 12, 1), date(2026, 3, 1))),
    (12, (date(2027, 12, 1), date(2028, 2, 29)), (date(2027, 9, 1), date(2027, 11, 30))),
    (12, (date(2026, 12, 1), date(2027, 11, 30)), (date(2025, 12, 1), date(2026, 11, 30))),
    (11, (date(2027, 11, 1), date(2028, 2, 29)), (date(2026, 11, 1), date(2027, 2, 28))),
    # a whole year from March: the whole year before, 29 February included
    (3, (date(2028, 3, 1), date(2029, 2, 28)), (date(2027, 3, 1), date(2028, 2, 29))),
    (3, (date(2027, 3, 1), date(2028, 2, 29)), (date(2026, 3, 1), date(2027, 2, 28))),
    (3, (date(2028, 3, 1), date(2029, 2, 27)), (date(2027, 3, 1), date(2028, 2, 27))),
    (4, (date(2028, 4, 1), date(2029, 3, 31)), (date(2027, 4, 1), date(2028, 3, 31))),
    (4, (date(2027, 4, 1), date(2028, 3, 31)), (date(2026, 4, 1), date(2027, 3, 31))),
])
def test_a_year_compares_with_the_year_before(set_profile, month, span, prev):
    set_profile(fy_start_month=month)
    assert comparison(span, "prev") == prev


@pytest.mark.parametrize("month, today, start", [
    (4, date(2026, 3, 31), date(2025, 4, 1)), (4, date(2026, 4, 1), date(2026, 4, 1)),
    (12, date(2026, 11, 30), date(2025, 12, 1)), (12, date(2026, 12, 1), date(2026, 12, 1)),
    (12, date(2027, 1, 1), date(2026, 12, 1)), (1, date(2027, 1, 1), date(2027, 1, 1)),
])
def test_the_warmed_year_is_the_one_trends_shows(set_profile, month, today, start):
    set_profile(fy_start_month=month)
    assert ticket_insight._presented_periods(today)[-1] == (start, today, "prev")


# ---------- cached figures ----------


@pytest.mark.parametrize("change", [{"timezone": "Asia/Tokyo"}, {"fy_start_month": 7}])
def test_changing_the_zone_or_the_year_never_shows_old_figures(client, admin_headers, freeze, change):
    freeze(utc(2026, 7, 1, 3))  # the same day in both zones
    calls = []
    for daily in (True, False):
        cached("k", lambda: calls.append(1), daily=daily)
        cached("k", lambda: calls.append(1), daily=daily)
    assert len(calls) == 2
    assert client.patch("/api/settings", json=change, headers=admin_headers).status_code == 200
    for daily in (True, False):
        cached("k", lambda: calls.append(1), daily=daily)
    assert len(calls) == 4


def test_a_result_computed_during_a_change_is_not_kept(set_profile):
    set_profile(fy_start_month=4)

    def compute():
        set_profile(fy_start_month=1)  # an admin saves while it runs: half of it used April
        return "mixed"

    cached("k", compute)
    set_profile(fy_start_month=4)
    assert cached("k", lambda: "right") == "right"


# ---------- once a day ----------


def test_the_sweep_counts_days_in_the_organisations_zone(set_profile, freeze, db_session):
    set_profile(timezone="Asia/Manila")
    user = make_user(db_session, "sam@example.com")
    db_session.add(Task(title="Renew", owner_id=user.id, start_date=date(2026, 7, 1), approval_due=date(2026, 7, 4)))
    key = WarehouseKey(label="Store", site="Main office")
    db_session.add(key)
    db_session.flush()
    db_session.add(KeyIssue(key_id=key.id, holder="Sam", issued_by_id=user.id, due_back=date(2026, 6, 30)))
    db_session.commit()

    def counts():
        sweep(db_session)
        due = db_session.query(Notification).filter_by(kind=NotificationKind.approval_due).count()
        return due, db_session.query(AuditLog).filter_by(action="key_overdue_posted").count()

    for when, expected in [
        (utc(2026, 6, 30, 15, 59), (0, 0)),  # 30 June, 23:59: four days ahead, and the key is due today
        (utc(2026, 6, 30, 16, 1), (1, 1)),  # 1 July, 00:01
        (utc(2026, 7, 1, 1, 0), (1, 1)),  # the same day after 08:00, a new one in UTC
        (utc(2026, 7, 1, 16, 1), (2, 2)),
    ]:
        freeze(when)
        before = {(type(r), r.id) for m in (Notification, AuditLog) for r in db_session.query(m)}
        got = counts()
        for model, column in ((Notification, "created_at"), (AuditLog, "at")):
            for row in db_session.query(model):
                if (model, row.id) not in before:
                    setattr(row, column, when)  # stamped by the real clock
        db_session.commit()
        assert got == expected, when
