from datetime import datetime, timezone

import app.db as db_module
from app.models import TicketBatch, TicketRow
from app.ticket_cache import cached
from tests.conftest import make_user


def _add(db, number):
    u = make_user(db, f"up{number}@example.com")
    b = TicketBatch(filename="x.xlsx", dataset="incident", row_count=1, uploaded_by_id=u.id)
    db.add(b)
    db.flush()
    db.add(TicketRow(batch_id=b.id, number=number, opened=datetime(2026, 7, 6, 9),
                     description="printer jam", caller="", department="",
                     incident_type="IT Systems", category="", subcategory="", state="Closed",
                     assignment_group="", assigned_to="", kind="Issue", topic="Printer Issue",
                     application=""))
    db.commit()


def test_cache_reuses_value_until_ticket_data_changes(db_session):
    calls = []
    compute = lambda: calls.append(1) or len(calls)  # noqa: E731
    assert cached("k", compute) == 1
    assert cached("k", compute) == 1  # served from cache
    _add(db_session, "INC1")  # committing a ticket row invalidates
    assert cached("k", compute) == 2


def test_insight_endpoint_reflects_new_upload(client, engineer_headers, db_session):
    q = "/api/tickets/insight?date_from=2026-07-06&date_to=2026-07-12"
    assert client.get(q, headers=engineer_headers).json()["data"]["totals"]["total"] == 0
    _add(db_session, "INC9")
    assert client.get(q, headers=engineer_headers).json()["data"]["totals"]["total"] == 1


def test_cache_evicts_least_recently_used_first(monkeypatch):
    import app.ticket_cache as ticket_cache

    monkeypatch.setattr(ticket_cache, "MAX_ENTRIES", 3)
    calls = []

    def compute(name):
        return lambda: calls.append(name) or name

    cached("heavy", compute("heavy"))
    for bucket in range(5):  # short-lived keys keep arriving
        cached(("bucket", bucket), compute(bucket))
        cached("heavy", compute("heavy"))  # still read every time
    assert calls.count("heavy") == 1
    assert len(ticket_cache._entries) == 3


def test_sqlite_connections_keep_a_page_cache_for_the_whole_db():
    with db_module.engine.connect() as conn:
        assert conn.exec_driver_sql("PRAGMA cache_size").scalar() == -db_module.PAGE_CACHE_KIB


def test_a_burst_of_writes_rewarms_once_after_the_last(monkeypatch):
    import threading
    import time

    from app import ticket_cache

    calls, done = [], threading.Event()
    monkeypatch.setattr(ticket_cache, "REWARM_SECONDS", 0.05)
    monkeypatch.setattr(ticket_cache, "_rewarm", lambda: (calls.append(1), done.set()))
    for _ in range(5):  # a Send to SVCLand click: a file every few seconds
        ticket_cache.bump()
    assert done.wait(2)
    time.sleep(0.1)
    assert calls == [1]


def test_callers_asking_at_once_share_one_compute():
    import threading

    started, release, calls, got = threading.Event(), threading.Event(), [], []

    def slow():
        calls.append(1)
        started.set()
        release.wait(2)
        return "scan"

    first = threading.Thread(target=lambda: got.append(cached("slow", slow)))
    first.start()
    assert started.wait(2)
    second = threading.Thread(target=lambda: got.append(cached("slow", slow)))  # a reload mid-scan
    second.start()
    release.set()
    first.join(2)
    second.join(2)
    assert calls == [1] and got == ["scan", "scan"]


def test_a_failed_compute_leaves_the_next_caller_to_try():
    def broken():
        raise RuntimeError("database busy")

    try:
        cached("flaky", broken)
    except RuntimeError:
        pass
    assert cached("flaky", lambda: "ok") == "ok"


def test_only_day_keyed_entries_expire_at_midnight(freeze):
    calls = []
    count = lambda name: lambda: calls.append(name) or name  # noqa: E731
    freeze(datetime(2026, 11, 13, 23, 59, 59, tzinfo=timezone.utc))
    cached("daily", count("daily"))
    cached("any day", count("any day"), daily=False)
    freeze(datetime(2026, 11, 14, tzinfo=timezone.utc))  # past midnight
    cached("daily", count("daily"))
    cached("any day", count("any day"), daily=False)
    assert calls == ["daily", "any day", "daily"]
