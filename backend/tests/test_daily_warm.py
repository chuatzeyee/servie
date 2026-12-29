"""The just-after-midnight rebuild of the day-keyed caches (app.daily_warm); time zones and clock
changes are in test_clock.py."""

from datetime import datetime, timedelta, timezone

from app.daily_warm import run_daily, seconds_until


def test_waits_until_just_after_the_next_local_midnight(set_profile):
    set_profile(timezone="Asia/Manila")
    assert seconds_until(datetime(2026, 11, 13, 15, 59, 0, tzinfo=timezone.utc)) == 90
    assert seconds_until(datetime(2026, 11, 13, 16, 0, 10, tzinfo=timezone.utc)) == 20
    assert seconds_until(datetime(2026, 11, 13, 16, 0, 30, tzinfo=timezone.utc)) == 86_400  # just ran: tomorrow


def test_runs_the_job_each_night_and_keeps_going_when_it_fails():
    now, runs = datetime(2026, 11, 13, 23, 59, tzinfo=timezone.utc), []

    def job():
        runs.append(now)
        if len(runs) == 1:
            raise RuntimeError("database busy")

    def wait(seconds):
        nonlocal now
        now += timedelta(seconds=seconds)
        return now.day > 16  # stop after three nights

    run_daily(job, wait=wait, now=lambda: now)
    assert runs == [datetime(2026, 11, day, 0, 0, 30, tzinfo=timezone.utc) for day in (14, 15, 16)]
