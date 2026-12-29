from datetime import date, datetime, timedelta, timezone
from unittest.mock import MagicMock
from zoneinfo import ZoneInfo

import pytest
from sqlalchemy import select

from app.models import TicketBatch, TicketGapAck, TicketRow, User
from app.routes.ticket_insight import build_digest
from app.ticket_insights import build_insight, build_insight_with_cut
from app.ticket_periods import comparison, period_label
from app.ticket_store import TicketFilters
from tests.conftest import make_user
from tests.ticket_fixtures import upload

pytestmark = pytest.mark.usefixtures("_plus_eight_from_april")  # its dates and hours are written for them
TODAY = date(2026, 10, 3)
WEEK = (date(2026, 7, 6), date(2026, 7, 12))  # Week 28, Mon–Sun
PREV_WEEK = date(2026, 6, 29)


def _seed(db, rows, uploaded=None):
    """rows: (dataset, number, opened, topic, kind[, extra fields dict]).

    `uploaded`: the batches' created_at (UTC); default now.
    """
    user = db.scalar(select(User)) or make_user(db, "seed@example.com")
    batches: dict[str, TicketBatch] = {}
    stamp = {"created_at": uploaded} if uploaded else {}
    for dataset, number, opened, topic, kind, *rest in rows:
        if dataset not in batches:
            batches[dataset] = TicketBatch(
                filename=f"{dataset}.xlsx", dataset=dataset, row_count=0, uploaded_by_id=user.id,
                **stamp,
            )
            db.add(batches[dataset])
            db.flush()
        fields = dict(state="Closed", description="", team="IT")
        fields.update(rest[0] if rest else {})
        db.add(TicketRow(batch_id=batches[dataset].id, number=number, opened=opened,
                         topic=topic, kind=kind, **fields))
    db.commit()


def _rows(n, day, topic="Printer Issue", kind="Issue", dataset="incident", prefix=None, **extra):
    tag = prefix or f"{topic[:3]}{day.isoformat()}"
    return [(dataset, f"{tag}-{i}", datetime.combine(day, datetime.min.time()) + timedelta(hours=9),
             topic, kind, extra) for i in range(n)]


def _insight(db, span=WEEK, scope="", compare="prev", noise="hide", filters=None, today=TODAY):
    return build_insight(db, scope, span[0], span[1], compare, noise,
                         filters or TicketFilters(), today=today)


def _by_label(rank_rows):
    return {r["label"]: r for r in rank_rows}


# ---------- period, buckets, comparison ----------


def test_week_period_uses_daily_buckets_and_previous_week(db_session):
    _seed(db_session, _rows(2, date(2026, 7, 6)) + _rows(1, date(2026, 7, 9), kind="Enquiry")
          + _rows(3, PREV_WEEK))
    data = _insight(db_session)
    period = data["period"]
    assert period["granularity"] == "day"
    assert period["label"] == "Week 28, 6-12 Jul 2026"
    assert period["days"] == 7
    assert (period["prev_from"], period["prev_to"]) == ("2026-06-29", "2026-07-05")
    series = data["series"]
    assert [p["key"] for p in series][0::6] == ["2026-07-06", "2026-07-12"]
    assert len(series) == 7
    assert series[0]["label"] == "Mon 6"
    assert [p["total"] for p in series] == [2, 0, 0, 1, 0, 0, 0]
    assert series[3]["enquiries"] == 1
    assert [p["prev"] for p in series] == [3, 0, 0, 0, 0, 0, 0]
    assert data["totals"]["prev"]["total"] == 3


def test_calendar_month_compares_with_previous_month(db_session):
    _seed(db_session, _rows(1, date(2026, 7, 31)) + _rows(2, date(2026, 6, 1)))
    data = _insight(db_session, span=(date(2026, 7, 1), date(2026, 7, 31)))
    period = data["period"]
    assert (period["prev_from"], period["prev_to"]) == ("2026-06-01", "2026-06-30")
    assert period["granularity"] == "day"
    assert period["label"] == "Jul 2026"
    assert len(data["series"]) == 31
    assert data["series"][0]["prev"] == 2
    assert data["series"][30]["prev"] is None  # June has no 31st


def test_yoy_shifts_364_days_for_short_periods(db_session):
    _seed(db_session, _rows(1, date(2025, 7, 7)))
    week = _insight(db_session, compare="yoy")["period"]
    assert (week["prev_from"], week["prev_to"]) == ("2025-07-07", "2025-07-13")
    half = _insight(db_session, span=(date(2026, 1, 1), date(2026, 6, 30)), compare="yoy")["period"]
    assert (half["prev_from"], half["prev_to"]) == ("2025-01-01", "2025-06-30")
    assert half["granularity"] == "week"
    year = _insight(db_session, span=(date(2025, 7, 1), date(2026, 6, 30)))["period"]
    assert year["granularity"] == "month"
    assert (year["prev_from"], year["prev_to"]) == ("2024-07-01", "2025-06-30")


def test_uneven_period_compares_with_equal_length_window(db_session):
    data = _insight(db_session, span=(date(2026, 7, 6), date(2026, 7, 15)))
    assert (data["period"]["prev_from"], data["period"]["prev_to"]) == ("2026-06-26", "2026-07-05")
    assert data["period"]["label"] == "6-15 Jul 2026"
    none = _insight(db_session, compare="none")
    assert none["period"]["prev_from"] is None
    assert none["totals"]["prev"] is None


def test_open_ended_period_resolves_to_data_bounds(db_session):
    _seed(db_session, _rows(1, date(2026, 1, 2)) + _rows(1, date(2026, 7, 13)))
    data = _insight(db_session, span=(None, None))
    period = data["period"]
    assert (period["date_from"], period["date_to"]) == ("2026-01-02", "2026-07-13")
    assert period["label"] == "All time"
    assert period["granularity"] == "month"
    assert data["series"][0]["key"] == "2026-01"
    assert data["series"][0]["label"] == "Jan 2026"
    assert data["totals"]["total"] == 2


def test_empty_database_all_time_has_no_period(db_session):
    data = _insight(db_session, span=(None, None))
    assert data["period"]["date_from"] is None
    assert data["totals"]["total"] == 0
    assert data["series"] == []
    assert data["findings"][0]["kind"] == "stale"


def test_delta_pct_null_when_previous_is_zero(db_session):
    _seed(db_session, _rows(3, date(2026, 7, 7)))
    deltas = _insight(db_session)["totals"]["delta_pct"]
    assert deltas == {"total": None, "issues": None, "enquiries": None}
    _seed(db_session, _rows(2, PREV_WEEK, prefix="prev"))
    totals = _insight(db_session)["totals"]
    # under DELTA_MIN_BASE (20) comparison tickets a % is noise: the count change only
    assert totals["delta_pct"]["total"] is None and totals["delta"]["total"] == 1
    printer = _by_label(_insight(db_session)["topics"])["Printer Issue"]
    assert (printer["prev"], printer["delta"], printer["delta_pct"]) == (2, 1, 50.0)
    none = _insight(db_session, compare="none")["totals"]
    assert none["delta_pct"]["total"] is None


def test_noise_hide_drops_context_everywhere_and_fallback_from_rankings(db_session):
    day = date(2026, 7, 7)
    _seed(db_session, _rows(2, day, application="Zoom")
          + _rows(1, day, topic="General Issue", application="Unspecified")
          + _rows(1, day, topic="Monitoring Alert"))
    hidden = _insight(db_session)
    assert [r["label"] for r in hidden["topics"]] == ["Printer Issue"]
    assert {r["label"] for r in hidden["families"]} == {"Hardware & Devices"}
    assert [r["label"] for r in hidden["applications"]] == ["Zoom"]
    assert hidden["totals"]["total"] == 3  # the alert leaves the totals, the fallback stays
    assert hidden["totals"]["by_class"] == {"demand": 2, "fallback": 1, "context": 1}
    shown = _insight(db_session, noise="show")
    classes = {r["label"]: r["cls"] for r in shown["topics"]}
    assert classes == {"Printer Issue": "demand", "General Issue": "fallback",
                       "Monitoring Alert": "context"}
    assert _by_label(shown["topics"])["Printer Issue"]["family"] == "Hardware & Devices"
    assert _by_label(shown["topics"])["Printer Issue"]["share"] == 50.0
    assert {r["label"] for r in shown["applications"]} == {"Zoom", "Unspecified"}


# ---------- staleness, findings, normal band ----------


def test_stale_finding_and_partial_period(db_session):
    _seed(db_session, _rows(2, date(2026, 7, 13)) + _rows(1, date(2026, 7, 8)))
    data = _insight(db_session, span=(date(2026, 7, 13), date(2026, 7, 19)))
    assert data["period"]["partial"] is True
    assert data["period"]["data_through"] == {"interaction": None, "incident": "2026-07-13"}
    first = data["findings"][0]
    assert (first["kind"], first["severity"]) == ("stale", "warn")
    assert first["text"] == "No incident data after 13 Jul. Upload the latest export"
    assert [p["partial"] for p in data["series"]] == [False] + [True] * 6
    covered = _insight(db_session)
    assert covered["period"]["partial"] is False
    assert all(f["kind"] != "stale" for f in covered["findings"])


def test_coverage_gaps_overlapping_the_period_flag_buckets_and_acks(db_session):
    _seed(db_session, _rows(1, date(2026, 6, 1)) + _rows(1, date(2026, 6, 20))
          + _rows(1, date(2026, 6, 25)))
    span = (date(2026, 6, 15), date(2026, 6, 21))
    data = _insight(db_session, span=span)
    assert data["period"]["gaps"] == [{"dataset": "incident", "from": "2026-06-02",
                                       "to": "2026-06-19", "acknowledged": False, "reason": "",
                                       "ack_id": None}]
    assert [p["gap"] for p in data["series"]] == [True] * 5 + [False] * 2
    ack = TicketGapAck(dataset="incident", date_from=date(2026, 6, 1), date_to=date(2026, 6, 30),
                       reason="Before the rollout")
    db_session.add(ack)
    db_session.commit()
    gap = _insight(db_session, span=span)["period"]["gaps"][0]
    assert (gap["acknowledged"], gap["reason"], gap["ack_id"]) == (True, "Before the rollout", ack.id)
    assert _insight(db_session, span=(date(2026, 6, 22), date(2026, 6, 28)))["period"]["gaps"] == []


def test_gaps_use_live_rows_like_sources(db_session):
    # INC-1 was re-exported with a corrected opened date: only its latest row counts
    stale = ("incident", "INC-1", datetime(2026, 6, 10, 9), "Printer Issue", "Issue")
    fixed = ("incident", "INC-1", datetime(2026, 6, 25, 9), "Printer Issue", "Issue")
    _seed(db_session, _rows(1, date(2026, 6, 1)) + [stale, fixed] + _rows(1, date(2026, 6, 30)))
    gaps = _insight(db_session, span=(date(2026, 6, 15), date(2026, 6, 21)))["period"]["gaps"]
    assert [(g["from"], g["to"]) for g in gaps] == [("2026-06-02", "2026-06-24")]


def test_current_week_is_partial_but_not_stale_with_todays_grace(db_session):
    _seed(db_session, _rows(1, date(2026, 7, 7)))
    data = _insight(db_session, span=(date(2026, 7, 6), date(2026, 7, 8)), today=date(2026, 7, 8))
    assert data["period"]["partial"] is True
    assert all(f["kind"] != "stale" for f in data["findings"])


def _walkups(first, last):
    days = [first + timedelta(days=i) for i in range((last - first).days + 1)]
    return [r for d in days for r in _rows(2, d, dataset="interaction", prefix=f"w{d}")]


def _seed_walkup_week_uploaded_monday(db):
    # walk-ups through Fri 10 Jul; 2026-07-12 17:00 UTC is Mon 13 Jul 01:00 local
    rows = _walkups(date(2026, 6, 29), date(2026, 7, 10))
    rows += _rows(4, date(2026, 7, 7), topic="Email Issue", dataset="interaction")
    _seed(db, rows, uploaded=datetime(2026, 7, 12, 17, 0))


@pytest.mark.parametrize("scope", ["interaction", ""])
def test_data_through_is_the_last_opened_day_like_sources(db_session, scope):
    # contract (models.ts): data_through = last opened date (raw, like /sources.last)...
    _seed_walkup_week_uploaded_monday(db_session)
    data = _insight(db_session, scope=scope, today=date(2026, 7, 14))
    assert data["period"]["data_through"]["interaction"] == "2026-07-10"
    # ...but the walk-up counter is closed on weekends (ticket_store.accounted_through): walk-ups
    # through Friday cover the week, so it is not partial, nothing is stale and the whole
    # week is comparable
    assert data["period"]["partial"] is False
    assert [p["partial"] for p in data["series"]] == [False] * 7
    kinds = [f["kind"] for f in data["findings"]]
    assert "stale" not in kinds
    assert "Email Issue: 4 tickets, none in the previous week" in [f["text"] for f in data["findings"]]


def test_digest_keeps_the_change_for_a_current_walkup_week(db_session):
    _seed_walkup_week_uploaded_monday(db_session)
    data, cut = build_insight_with_cut(db_session, "interaction", *WEEK, "prev", "hide",
                                       TicketFilters(), today=date(2026, 7, 14))
    assert cut is None
    digest = build_digest(data, "interaction", cut)
    # 14 comparison tickets is under DELTA_MIN_BASE, so the count without a %
    assert "Comparison period 2026-06-29 to 2026-07-05: 14 tickets\n" in digest
    assert "Note:" not in digest and "No walk-up data" not in digest


def test_walkup_weekend_is_covered_whatever_the_upload_day(db_session):
    # Sat 11 Jul 09:00 local upload: Friday is complete and the counter is shut Sat/Sun
    rows = _walkups(date(2026, 6, 29), date(2026, 7, 10))
    rows += _rows(4, date(2026, 7, 7), topic="Email Issue", dataset="interaction")
    _seed(db_session, rows, uploaded=datetime(2026, 7, 11, 1, 0))
    data = _insight(db_session, scope="interaction", today=date(2026, 7, 14))
    texts = [f["text"] for f in data["findings"]]
    assert all(f["kind"] != "stale" for f in data["findings"])
    assert "Email Issue: 4 tickets, none in the previous week" in texts


def test_walkups_uploaded_during_friday_compare_through_thursday(db_session):
    # Fri 10 Jul 10:00 local upload: Friday itself is incomplete, so findings stop at Thursday
    rows = _walkups(date(2026, 6, 29), date(2026, 7, 10))
    rows += _rows(4, date(2026, 7, 7), topic="Email Issue", dataset="interaction")
    _seed(db_session, rows, uploaded=datetime(2026, 7, 10, 2, 0))
    data = _insight(db_session, scope="interaction", today=date(2026, 7, 14))
    texts = [f["text"] for f in data["findings"]]
    assert ("Email Issue: 4 tickets over 6-9 Jul, none on the same days of the previous week"
            in texts)


def test_missing_weekday_is_never_covered_by_a_later_upload(db_session):
    # data ends Thursday: Friday is a working day, so the Monday upload does not cover it
    _seed(db_session, _walkups(date(2026, 7, 6), date(2026, 7, 9)),
          uploaded=datetime(2026, 7, 13, 1, 0))
    data = _insight(db_session, scope="interaction", today=date(2026, 7, 14))
    assert data["period"]["data_through"]["interaction"] == "2026-07-09"
    assert data["period"]["partial"] is True
    assert data["findings"][0]["kind"] == "stale"


def _history(last_monday, weeks=8, printer=20, email=5):
    """`weeks` full Mon–Sun incident weeks ending the Sunday before `last_monday`."""
    rows = []
    for k in range(weeks * 7):
        day = last_monday - timedelta(days=k + 1)
        rows += _rows(printer, day, prefix=f"p{day}") + _rows(email, day, topic="Email Issue",
                                                               prefix=f"e{day}")
    return rows


CUT_KINDS = {"normal", "volume", "riser", "new", "faller", "busiest_day"}


def test_stale_week_claims_nothing_from_missing_days(db_session):
    # export pulled Mon 13 Jul 10:00 local: Monday itself is incomplete, the rest missing
    rows = _history(date(2026, 7, 13)) + _rows(2, date(2026, 7, 13), prefix="mon")
    _seed(db_session, rows, uploaded=datetime(2026, 7, 13, 2, 0))
    data = _insight(db_session, span=(date(2026, 7, 13), date(2026, 7, 19)),
                    today=date(2026, 7, 21))
    assert data["period"]["partial"] is True
    assert data["totals"]["normal"] is None
    assert data["findings"][0]["kind"] == "stale"
    assert not CUT_KINDS & {f["kind"] for f in data["findings"]}
    # no complete day: the KPI tiles compare nothing rather than 2 tickets with a whole week
    assert data["totals"]["prev"] is None and data["totals"]["prev_from"] is None
    assert data["totals"]["delta_pct"]["total"] is None


def test_week_in_progress_compares_only_the_same_complete_days(db_session):
    # today Wed 15 Jul; the export was pulled Tue 14 Jul 10:00 local, so Monday is complete
    rows = _history(date(2026, 7, 13)) + _rows(30, date(2026, 7, 13), prefix="mon")
    rows += _rows(5, date(2026, 7, 13), topic="Email Issue", prefix="emon")
    rows += _rows(2, date(2026, 7, 14), topic="Email Issue", prefix="etue")
    _seed(db_session, rows, uploaded=datetime(2026, 7, 14, 2, 0))
    data = _insight(db_session, span=(date(2026, 7, 13), date(2026, 7, 19)),
                    today=date(2026, 7, 15))
    assert data["period"]["partial"] is True
    assert data["totals"]["normal"] is None  # a week in progress is never 'below normal'
    texts = [f["text"] for f in data["findings"]]
    assert texts[:2] == [
        "Tickets up 40% over 13 Jul vs the same days of the previous week (35 vs 25)",
        "Printer Issue rose to 30 (+10) over 13 Jul",
    ]
    kinds = {f["kind"] for f in data["findings"]}
    assert "stale" not in kinds and "busiest_day" not in kinds and "faller" not in kinds


def test_incident_weekend_is_never_assumed(db_session):
    # monitoring alerts run 24/7: incidents through Friday uploaded Monday stop at Friday
    rows = _history(date(2026, 7, 6)) + [
        r for k in range(5) for r in _rows(25, date(2026, 7, 6) + timedelta(days=k),
                                           prefix=f"w{k}")]
    _seed(db_session, rows, uploaded=datetime(2026, 7, 13, 1, 0))
    data = _insight(db_session, scope="incident", today=date(2026, 7, 14))
    assert data["totals"]["normal"] is None
    texts = [f["text"] for f in data["findings"]]
    assert texts[0] == "No incident data after 10 Jul. Upload the latest export"
    assert "Email Issue fell to 0 (-25) over 6-10 Jul" in texts


def test_digest_compares_the_same_leading_days_when_partial(db_session):
    rows = _history(date(2026, 7, 13)) + _rows(30, date(2026, 7, 13), prefix="mon")
    _seed(db_session, rows, uploaded=datetime(2026, 7, 14, 2, 0))
    week = (date(2026, 7, 13), date(2026, 7, 19))
    data, cut = build_insight_with_cut(db_session, "incident", *week, "prev", "hide",
                                       TicketFilters(), today=date(2026, 7, 15))
    assert cut == date(2026, 7, 13)
    digest = build_digest(data, "incident", cut)
    # Monday 13 Jul against Monday 6 Jul, never one day against a whole week
    assert "Comparison period 2026-07-06 to 2026-07-06: 25 tickets (change +20.0%)" in digest
    assert (data["totals"]["prev_from"], data["totals"]["prev_to"]) == ("2026-07-06", "2026-07-06")
    assert data["totals"]["delta"]["total"] == 5
    assert ("Note: the uploaded data runs only through 2026-07-13, so the period is incomplete; "
            "the change figures and key findings compare the same days only.") in digest


def test_digest_says_when_no_complete_day_is_compared(db_session):
    # export pulled Mon 13 Jul 10:00 local: not even Monday is complete
    rows = _history(date(2026, 7, 13)) + _rows(2, date(2026, 7, 13), prefix="mon")
    _seed(db_session, rows, uploaded=datetime(2026, 7, 13, 2, 0))
    data, cut = build_insight_with_cut(db_session, "incident", date(2026, 7, 13),
                                       date(2026, 7, 19), "prev", "hide", TicketFilters(),
                                       today=date(2026, 7, 21))
    assert cut == date(2026, 7, 12)
    digest = build_digest(data, "incident", cut)
    assert "(change" not in digest
    assert ("Note: no complete day of this period has been uploaded yet, so the key findings "
            "draw no comparison.") in digest


def test_analyse_digest_uses_the_comparison_cut(client, engineer_headers, db_session,
                                                 monkeypatch):
    seen = MagicMock()
    seen.name = "azure"
    seen.analyse_tickets.return_value = "narrative"
    monkeypatch.setattr("app.ai.provider.get_provider", lambda: seen)
    _seed_walkup_week_uploaded_monday(db_session)
    resp = client.post("/api/tickets/analyse", headers=engineer_headers,
                       params={"scope": "interaction", "date_from": "2026-07-06",
                               "date_to": "2026-07-12"})
    assert resp.status_code == 200 and resp.json()["data"]["provider"] == "azure"
    digest = seen.analyse_tickets.call_args.args[0]
    assert "Comparison period 2026-06-29 to 2026-07-05: 14 tickets" in digest
    assert "Note:" not in digest


def test_local_day_and_short_span_edges():
    from app.ticket_periods import local_day, short_span

    assert local_day(None) is None
    assert local_day(datetime(2026, 7, 12, 16, 0, tzinfo=timezone.utc)) == date(2026, 7, 13)
    assert short_span((date(2026, 6, 30), date(2026, 7, 1))) == "30 Jun to 1 Jul"


def test_riser_and_new_findings(db_session):
    rows = (_rows(4, PREV_WEEK) + _rows(6, PREV_WEEK, topic="Email Issue")
            + _rows(2, PREV_WEEK, topic="Hardware Issue"))
    for offset in range(5):  # spread the week so no single day dominates
        day = WEEK[0] + timedelta(days=offset)
        rows += _rows(2 if offset < 4 else 1, day, prefix=f"p{offset}")
        rows += _rows(2 if offset < 3 else 1, day, topic="Updates or Patching",
                      prefix=f"o{offset}")
    rows += _rows(1, WEEK[0], topic="Email Issue", prefix="e")
    rows += _rows(3, WEEK[0], topic="Hardware Issue", prefix="h")
    rows += _rows(1, WEEK[1], topic="Monitoring Alert")  # data through Sunday
    _seed(db_session, rows)
    data = _insight(db_session)
    topics = _by_label(data["topics"])
    assert (topics["Printer Issue"]["count"], topics["Printer Issue"]["delta"]) == (9, 5)
    assert topics["Updates or Patching"]["new"] is True
    assert topics["Printer Issue"]["new"] is False
    by_kind = {f["kind"]: f for f in data["findings"]}
    assert by_kind["riser"]["text"] == "Printer Issue rose to 9 (+5)"
    assert by_kind["riser"]["filter"] == {"topic": "Printer Issue"}
    assert by_kind["new"]["text"] == "Updates or Patching: 8 tickets, none in the previous week"
    assert by_kind["faller"]["text"] == "Email Issue fell to 1 (-5)"
    risers = [f["text"] for f in data["findings"] if f["kind"] == "riser"]
    assert not any("Updates or Patching" in t for t in risers)  # new topics are reported once, as new
    assert len(data["findings"]) <= 5


def test_comparison_before_any_data_claims_nothing_new(db_session):
    _seed(db_session, _rows(5, date(2026, 7, 7)) + _rows(1, date(2026, 7, 12)))
    data = _insight(db_session, span=(None, None))
    # 7-12 Jul is under a week: the same weekdays one week earlier, before the data starts
    assert (data["period"]["prev_from"], data["period"]["prev_to"]) == ("2026-06-30", "2026-07-05")
    assert data["topics"][0]["new"] is False
    assert all(f["kind"] not in ("new", "riser", "faller") for f in data["findings"])


def test_volume_finding_uses_period_noun(db_session):
    _seed(db_session, _rows(20, PREV_WEEK) + _rows(10, date(2026, 7, 7))
          + _rows(10, date(2026, 7, 8), topic="Email Issue") + _rows(10, date(2026, 7, 9),
                                                                      topic="Hardware Issue")
          + _rows(1, WEEK[1], topic="Monitoring Alert"))  # data through Sunday
    texts = [f["text"] for f in _insight(db_session)["findings"]]
    assert "Tickets up 50% on the previous week (30 vs 20)" in texts  # the alert is hidden


def test_normal_band_only_for_single_week_with_8_weeks_history(db_session):
    rows = []
    for k in range(1, 11):  # weeks before Week 28 carry 1..10 tickets
        rows += _rows(k, WEEK[0] - timedelta(weeks=k), prefix=f"h{k}")
    rows += _rows(11, WEEK[0]) + _rows(1, WEEK[1], prefix="sun")  # covered through Sunday
    _seed(db_session, rows)
    normal = _insight(db_session)["totals"]["normal"]
    assert normal == {"p10": 1, "median": 5, "p90": 9, "status": "above", "weeks": 10}
    finding = _by_kind(_insight(db_session))["normal"]
    assert finding["text"] == "Volume above normal: 12 tickets vs usual 1-9"
    two_weeks = _insight(db_session, span=(WEEK[0], WEEK[1] + timedelta(days=7)))
    assert two_weeks["totals"]["normal"] is None
    short = _insight(db_session, span=(WEEK[0] - timedelta(weeks=4), WEEK[1] - timedelta(weeks=4)))
    assert short["totals"]["normal"] is None  # only 6 weeks of history before it


def _by_kind(data):
    return {f["kind"]: f for f in data["findings"]}


# ---------- timezone, scope, resolution, repeat, heatmap, filters ----------


def test_late_evening_ticket_stays_on_its_day(db_session):
    _seed(db_session, [("incident", "LATE", datetime(2026, 7, 6, 23, 30), "Printer Issue", "Issue")])
    data = _insight(db_session)
    assert data["series"][0]["key"] == "2026-07-06"
    assert data["series"][0]["total"] == 1
    assert data["heatmap"]["cells"][0][23] == 1


def test_all_scope_with_one_dataset(db_session):
    _seed(db_session, _rows(3, date(2026, 7, 7)) + _rows(1, date(2026, 7, 12)))
    data = _insight(db_session)
    assert data["totals"]["by_dataset"] == {"incident": 4, "interaction": 0}
    assert data["period"]["partial"] is False
    assert data["period"]["data_through"]["interaction"] is None
    assert all(f["kind"] != "stale" for f in data["findings"])
    walkups = _insight(db_session, scope="interaction")
    assert walkups["totals"]["total"] == 0
    assert walkups["findings"][0]["text"] == "No walk-up data uploaded yet. Upload an export"


def test_resolution_stats_from_resolved_at(db_session):
    opened = datetime(2026, 7, 7, 9)
    rows = []
    for i, (hours, priority) in enumerate(
        [(2, "1 - Critical"), (10, "2 - High"), (30, "2 - High"), (100, "4 - Low")]
    ):
        rows.append(("incident", f"R{i}", opened, "Printer Issue", "Issue",
                     {"resolved_at": opened + timedelta(hours=hours), "priority": priority}))
    rows.append(("incident", "C1", opened, "Email Issue", "Issue",
                 {"closed_at": opened + timedelta(hours=200), "priority": "4 - Low"}))
    rows.append(("incident", "NEG", opened, "Email Issue", "Issue",
                 {"resolved_at": opened - timedelta(hours=1)}))
    _seed(db_session, rows)
    res = _insight(db_session)["resolution"]
    assert (res["count"], res["median_hours"], res["p90_hours"]) == (5, 30.0, 200.0)
    assert res["within"] == {"1d": 40.0, "3d": 60.0, "5d": 80.0}
    assert res["by_priority"][0] == {"label": "1 - Critical", "count": 1, "median_hours": 2.0}
    assert res["by_priority"][-1] == {"label": "4 - Low", "count": 2, "median_hours": 100.0}
    assert res["by_topic"][0] == {"label": "Printer Issue", "count": 4, "median_hours": 10.0}
    assert _insight(db_session)["series"][1]["median_resolution_hours"] == 30.0


def test_resolution_null_without_timestamps(db_session):
    _seed(db_session, _rows(2, date(2026, 7, 7)))
    data = _insight(db_session)
    assert data["resolution"] is None
    assert data["series"][1]["median_resolution_hours"] is None


def test_repeat_counts_third_contact_within_30_days(db_session):
    def contact(caller, day, n):
        return ("incident", f"{caller}{n}", datetime.combine(day, datetime.min.time()),
                "Printer Issue", "Issue", {"caller": caller})

    _seed(db_session, [
        contact("Alice", date(2026, 6, 20), 1), contact("Alice", date(2026, 6, 30), 2),
        contact("Alice", date(2026, 7, 7), 3),
        contact("Bob", date(2026, 5, 1), 1), contact("Bob", date(2026, 6, 30), 2),
        contact("Bob", date(2026, 7, 8), 3),
        contact("Carol", date(2026, 7, 6), 1), contact("Carol", date(2026, 7, 7), 2),
        contact("Carol", date(2026, 7, 8), 3),
        contact("", date(2026, 7, 8), 1),
    ])
    assert _insight(db_session)["repeat"] == {"share": 33.3, "tickets": 2, "callers": 2}


def test_heatmap_monday_is_row_zero(db_session):
    _seed(db_session, [
        ("incident", "MON", datetime(2026, 7, 6, 9, 15), "Printer Issue", "Issue"),
        ("incident", "MON2", datetime(2026, 7, 6, 9, 45), "Printer Issue", "Issue"),
        ("incident", "SUN", datetime(2026, 7, 12, 18), "Printer Issue", "Issue"),
    ])
    heatmap = _insight(db_session)["heatmap"]
    assert len(heatmap["cells"]) == 7 and len(heatmap["cells"][0]) == 24
    assert heatmap["cells"][0][9] == 2
    assert heatmap["cells"][6][18] == 1
    assert heatmap["max"] == 2


def test_filters_narrow_everything(db_session):
    day = date(2026, 7, 7)
    _seed(db_session, _rows(2, day) + _rows(3, day, topic="Email Issue", team="Network"))
    data = _insight(db_session, filters=TicketFilters(topic="Printer Issue"))
    assert data["totals"]["total"] == 2
    assert sum(p["total"] for p in data["series"]) == 2
    assert [r["label"] for r in data["topics"]] == ["Printer Issue"]
    assert [r["label"] for r in data["teams"]] == ["IT"]
    family = _insight(db_session, filters=TicketFilters(family="Files & Collaboration"))
    assert family["totals"]["total"] == 3


def test_quality_counts_fallback_and_label_sources(db_session):
    day = date(2026, 7, 7)
    _seed(db_session, _rows(3, day, label_source="ai") + _rows(1, day, topic="General Issue")
          + _rows(1, day, topic="Unclassified (no description)", label_source="manual"))
    data = _insight(db_session)
    assert data["quality"] == {"fallback": 2, "fallback_pct": 40.0, "context": 0,
                               "ai_labelled": 3, "manual": 1, "unclassified": 1}
    assert "quality" in _by_kind(data)
    assert data["totals"]["open"] == 0


def test_spark_covers_eight_weeks_ending_with_the_period(db_session):
    _seed(db_session, _rows(2, WEEK[0]) + _rows(1, WEEK[0] - timedelta(weeks=7), prefix="old"))
    spark = _insight(db_session)["spark"]
    assert [s["key"] for s in spark][0::7] == ["2026-05-18", "2026-07-06"]
    assert [s["total"] for s in spark] == [1, 0, 0, 0, 0, 0, 0, 2]


# ---------- endpoints ----------

INSIGHT_KEYS = {"period", "totals", "series", "spark", "topics", "families", "applications",
                "teams", "departments", "priorities", "topic_series", "heatmap", "resolution",
                "repeat", "findings", "quality", "service"}
PERIOD_KEYS = {"date_from", "date_to", "label", "days", "granularity", "compare", "prev_from",
               "prev_to", "data_through", "partial", "gaps"}
TOTALS_KEYS = {"total", "issues", "enquiries", "by_dataset", "by_class", "hidden", "open"}
SERIES_KEYS = {"key", "label", "total", "issues", "enquiries", "prev", "partial", "gap",
               "median_resolution_hours"}
RANK_KEYS = {"label", "count", "prev", "delta", "delta_pct", "issues", "enquiries", "share",
             "cls", "new"}


def test_insight_endpoint_contract_keys(client, engineer_headers):
    upload(client, engineer_headers)
    resp = client.get("/api/tickets/insight", headers=engineer_headers,
                      params={"date_from": "2026-06-01", "date_to": "2026-06-07", "noise": "show"})
    assert resp.status_code == 200, resp.text
    data = resp.json()["data"]
    assert set(data) == INSIGHT_KEYS
    assert set(data["period"]) == PERIOD_KEYS
    assert set(data["totals"]) == TOTALS_KEYS | {"prev", "prev_from", "prev_to", "delta",
                                                 "delta_pct", "normal", "compared", "compared_to"}
    assert set(data["service"]) == {"walkups_helped", "resolved_3d", "csat", "series"}
    assert set(data["totals"]["prev"]) == TOTALS_KEYS
    assert set(data["series"][0]) == SERIES_KEYS
    assert set(data["topics"][0]) == RANK_KEYS | {"family"}
    assert set(data["applications"][0]) == RANK_KEYS
    assert set(data["spark"][0]) == {"key", "total", "issues", "enquiries"}
    assert set(data["repeat"]) == {"share", "tickets", "callers"}
    assert data["totals"]["total"] == 3
    assert data["totals"]["open"] == 2


@pytest.mark.parametrize("params", [{"compare": "bogus"}, {"noise": "x"}, {"scope": "bogus"},
                                    {"date_from": "2026-07-10", "date_to": "2026-07-01"},
                                    {"date_from": "not-a-date"}])
def test_insight_rejects_bad_params(client, engineer_headers, params):
    resp = client.get("/api/tickets/insight", headers=engineer_headers, params=params)
    assert resp.status_code == 400


def test_insight_requires_login(client):
    assert client.get("/api/tickets/insight").status_code == 401


class TestAnalyse:
    def test_analyse_returns_narrative(self, client, engineer_headers):
        upload(client, engineer_headers)
        resp = client.post("/api/tickets/analyse", headers=engineer_headers,
                           params={"date_from": "2026-06-01", "date_to": "2026-06-07"})
        assert resp.status_code == 200
        data = resp.json()["data"]
        assert data["provider"] == "local"
        assert "3 tickets" in data["analysis"]  # the short built-in summary, not the digest
        assert "VPN or Remote Access" in data["analysis"]
        assert "Top 10 applications" not in data["analysis"]

        empty = client.post("/api/tickets/analyse", headers=engineer_headers,
                            params={"date_from": "2030-01-01"})
        assert empty.status_code == 400

    def test_analyse_aggregate(self, client, engineer_headers):
        upload(client, engineer_headers)
        a = client.post("/api/tickets/analyse", headers=engineer_headers)
        assert a.status_code == 200
        assert a.json()["data"]["analysis"]
        scoped = client.post("/api/tickets/analyse?scope=interaction", headers=engineer_headers)
        assert scoped.status_code == 400  # no walk-ups uploaded: nothing to analyse
        bad = client.post("/api/tickets/analyse?scope=bogus", headers=engineer_headers)
        assert bad.status_code == 400

    def test_batch_analyse_is_retired(self, client, engineer_headers):
        batch_id = upload(client, engineer_headers).json()["data"]["id"]
        resp = client.post(f"/api/tickets/batches/{batch_id}/analyse", headers=engineer_headers)
        assert resp.status_code in (404, 405)

    def test_analyse_reports_actual_provider(self, client, engineer_headers):
        upload(client, engineer_headers)
        resp = client.post("/api/tickets/analyse", headers=engineer_headers)
        data = resp.json()["data"]
        assert data["provider"] == "local"
        # naive local wall clock like every other datetime in the contract
        stamp = datetime.fromisoformat(data["generated_at"])
        assert stamp.tzinfo is None and not data["generated_at"].endswith(("Z", "+00:00"))
        now_local = datetime.now(ZoneInfo("Asia/Manila")).replace(tzinfo=None)
        assert abs((now_local - stamp).total_seconds()) < 120

    def test_analyse_falls_back_to_local_when_azure_fails(self, client, engineer_headers,
                                                          monkeypatch):
        failing = MagicMock()
        failing.name = "azure"
        failing.analyse_tickets.side_effect = RuntimeError("Azure down")
        monkeypatch.setattr("app.ai.provider.get_provider", lambda: failing)
        upload(client, engineer_headers)
        resp = client.post("/api/tickets/analyse", headers=engineer_headers)
        assert resp.status_code == 200
        assert resp.json()["data"]["provider"] == "local"
        source = failing.analyse_tickets.call_args.args[1]
        assert "incident" in source.lower()


def test_azure_prompt_names_the_dataset():
    from app.ai.provider import AzureProvider

    provider = AzureProvider.__new__(AzureProvider)
    provider._client = MagicMock()
    provider._deployment = "gpt"
    provider._client.chat.completions.create.return_value.choices = [
        MagicMock(message=MagicMock(content="ok"))
    ]
    assert provider.analyse_tickets("Total tickets: 3", "walk-up records") == "ok"
    prompt = provider._client.chat.completions.create.call_args.kwargs["messages"][0]["content"]
    assert "walk-up records" in prompt
    assert "incident export" not in prompt


# ---------- period labels and digest ----------


@pytest.mark.parametrize("span, label", [
    ((date(2025, 12, 29), date(2026, 1, 4)), "Week 1, 29 Dec 2025 to 4 Jan 2026"),
    ((date(2026, 1, 1), date(2026, 7, 31)), "Jan to Jul 2026"),
    ((date(2025, 10, 1), date(2026, 9, 30)), "Oct 2025 to Sep 2026"),
    ((date(2026, 1, 3), date(2026, 7, 31)), "3 Jan to 31 Jul 2026"),
    ((date(2026, 7, 14), date(2026, 7, 14)), "14 Jul 2026"),
    ((None, date(2026, 7, 31)), "Until 31 Jul 2026"),
    ((date(2026, 7, 1), None), "From 1 Jul 2026"),
])
def test_period_label_matches_frontend_wording(span, label):
    assert period_label(*span) == label


def test_yoy_long_period_ending_on_leap_day():
    assert comparison((date(2027, 11, 1), date(2028, 2, 29)), "yoy") == (
        date(2026, 11, 1), date(2027, 2, 28))


def test_busiest_day_of_a_month_names_the_date(db_session):
    _seed(db_session, _rows(4, date(2026, 7, 14)) + _rows(1, date(2026, 7, 2), prefix="a")
          + _rows(1, date(2026, 7, 31), prefix="b"))
    data = _insight(db_session, span=(date(2026, 7, 1), date(2026, 7, 31)))
    assert _by_kind(data)["busiest_day"]["text"] == "Tuesday 14 Jul carried 66.7% of the month"


def test_digest_lists_monthly_spikes_and_resolution(db_session):
    opened = datetime(2026, 3, 3, 9)
    rows = _rows(1, date(2026, 1, 5)) + _rows(1, date(2026, 2, 2))
    rows += [("incident", f"R{i}", opened, "Printer Issue", "Issue",
              {"resolved_at": opened + timedelta(hours=5)}) for i in range(6)]
    _seed(db_session, rows)
    data = _insight(db_session, span=(date(2026, 1, 1), date(2026, 3, 31)))
    digest = build_digest(data, "incident", None)
    assert "Source: Incidents" in digest
    assert "Weeks well above average" in digest
    assert "- 6 resolved tickets; median 5.0 h, 90th percentile 5.0 h" in digest
    assert "Busiest" not in digest


def test_comparison_findings_skip_a_dataset_missing_from_the_comparison(db_session):
    # incidents span both weeks; walk-ups only begin this week, so counting them would read
    # as growth: volume and topic findings compare incidents alone and say so
    rows = []
    for k in range(14):
        day = PREV_WEEK + timedelta(days=k)
        rows += _rows(5, day, prefix=f"p{day}")
    rows += _rows(5, PREV_WEEK, topic="Email Issue", prefix="eprev")
    rows += _rows(15, WEEK[0], topic="Email Issue", prefix="ecur")
    for k in range(5):
        day = WEEK[0] + timedelta(days=k)
        rows += _rows(6, day, topic="Authenticator or MFA", dataset="interaction", prefix=f"w{day}")
    _seed(db_session, rows)
    data = _insight(db_session, today=date(2026, 7, 14))
    texts = [f["text"] for f in data["findings"]]
    assert texts[:2] == [
        "Incidents up 25% on the previous week (50 vs 40)",
        "Email Issue rose to 15 (+10) among incidents",
    ]
    assert not any("Authenticator or MFA" in t or t.startswith("Tickets") for t in texts)
    assert data["totals"]["total"] == 80  # the KPI totals still count every dataset
