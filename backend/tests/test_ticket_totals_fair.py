"""Totals the UI can print as is: totals.hidden says how many alerts noise=hide left out,
the digest never calls hidden alerts part of the total, and the KPI change compares like
with like (the same leading days of a cut-short period, no % on a base under 20)."""

from datetime import date, datetime

from app.routes.ticket_insight import build_digest, local_summary
from app.ticket_insights import DELTA_MIN_BASE, build_insight, build_insight_with_cut
from app.ticket_store import TicketFilters
from tests.test_ticket_insights import _history, _rows, _seed

ALERT = "Monitoring Alert"
WEEK = (date(2026, 7, 6), date(2026, 7, 12))
PREV_MONDAY = date(2026, 6, 29)
TODAY = date(2026, 10, 3)
IN_PROGRESS = (date(2026, 7, 13), date(2026, 7, 19))


def _insight(db, span=WEEK, noise="hide", filters=None, today=TODAY):
    return build_insight(db, "", span[0], span[1], "prev", noise,
                         filters or TicketFilters(), today=today)


def _seed_week(db, prev=25):
    """This week (data through its Sunday): 30 printer + 6 alerts; the week before: `prev`
    printer + 4 alerts."""
    _seed(db, _rows(30, date(2026, 7, 12)) + _rows(6, date(2026, 7, 8), topic=ALERT)
          + _rows(prev, PREV_MONDAY, prefix="prev") + _rows(4, PREV_MONDAY, topic=ALERT,
                                                             prefix="pa"))


# ---------- totals.hidden ----------


def test_hidden_counts_what_noise_hide_left_out(db_session):
    _seed_week(db_session)
    hide, show = _insight(db_session), _insight(db_session, noise="show")
    assert hide["totals"]["hidden"] == 6 and hide["totals"]["prev"]["hidden"] == 4
    assert hide["totals"]["total"] + hide["totals"]["hidden"] == show["totals"]["total"] == 36
    assert show["totals"]["hidden"] == 0 and show["totals"]["prev"]["hidden"] == 0


def test_hidden_is_zero_when_the_filter_asks_for_alerts(db_session):
    _seed_week(db_session)
    data = _insight(db_session, filters=TicketFilters(topic=ALERT))
    assert data["totals"]["total"] == 6 and data["totals"]["hidden"] == 0
    assert local_summary(data, None).count("Includes 6 monitoring alerts") == 1


# ---------- the AI digest ----------


def test_digest_under_hide_says_alerts_are_left_out_not_of_which(db_session):
    _seed_week(db_session)
    digest = build_digest(_insight(db_session), "", None)
    assert "Total tickets: 30" in digest
    assert "Monitoring alerts/facilities left out of every figure below: 6." in digest
    assert "Of which monitoring" not in digest


def test_digest_under_show_keeps_of_which(db_session):
    _seed_week(db_session)
    digest = build_digest(_insight(db_session, noise="show"), "", None)
    assert "Total tickets: 36" in digest
    assert "Of which monitoring alerts/facilities (not IT demand): 6;" in digest
    assert "left out" not in digest


# ---------- the KPI change ----------


def test_change_needs_a_base_of_twenty(db_session):
    _seed_week(db_session, prev=DELTA_MIN_BASE - 1)
    totals = _insight(db_session)["totals"]
    assert totals["prev"]["total"] == 19
    assert totals["delta"] == {"total": 11, "issues": 11, "enquiries": 0}
    assert totals["delta_pct"]["total"] is None


def test_change_at_twenty_or_more_is_a_percentage(db_session):
    _seed_week(db_session, prev=25)
    totals = _insight(db_session)["totals"]
    assert totals["delta_pct"]["total"] == 20.0 and totals["delta"]["total"] == 5
    assert (totals["prev_from"], totals["prev_to"]) == ("2026-06-29", "2026-07-05")


def test_week_in_progress_compares_the_same_leading_days(db_session):
    # export pulled Tue 14 Jul 09:00 local holding Monday only: Monday is complete
    _seed(db_session, _history(date(2026, 7, 13)) + _rows(30, date(2026, 7, 13), prefix="m"),
          uploaded=datetime(2026, 7, 14, 1, 0))
    data, cut = build_insight_with_cut(db_session, "incident", *IN_PROGRESS, "prev", "hide",
                                       TicketFilters(), today=date(2026, 7, 15))
    totals = data["totals"]
    assert cut == date(2026, 7, 13)
    # Mon 13 Jul vs Mon 6 Jul (25), never Monday alone vs the whole week before (175)
    assert totals["prev"]["total"] == 25
    assert (totals["prev_from"], totals["prev_to"]) == ("2026-07-06", "2026-07-06")
    assert totals["delta_pct"]["total"] == 20.0 and totals["delta"]["total"] == 5
    assert data["period"]["prev_to"] == "2026-07-12"  # the period's comparison is unchanged
    head = local_summary(data, cut).splitlines()[0]
    assert "so far (the data runs through Mon 13 Jul), up 20% on the same days of the " \
           "previous week (25)." in head


def test_change_leaves_out_tickets_after_the_cut(db_session):
    # pulled Tue 14 Jul 10:00 local: Tuesday is half there, so the change compares Monday's 30
    # with Mon 6 Jul's 25; the total still holds Tuesday's 3
    rows = _history(date(2026, 7, 13)) + _rows(30, date(2026, 7, 13), prefix="m")
    rows += _rows(3, date(2026, 7, 14), prefix="t")
    _seed(db_session, rows, uploaded=datetime(2026, 7, 14, 2, 0))
    data, cut = build_insight_with_cut(db_session, "incident", *IN_PROGRESS, "prev", "hide",
                                       TicketFilters(), today=date(2026, 7, 15))
    totals = data["totals"]
    assert cut == date(2026, 7, 13) and totals["total"] == 33
    assert totals["prev"]["total"] == 25 and totals["compared"] == 30
    assert totals["compared_to"] == "2026-07-13"
    assert totals["delta"]["total"] == 5 and totals["delta_pct"]["total"] == 20.0
    assert "up 20% on the same days of the previous week (30 vs 25)." in local_summary(data, cut)
    assert "against 30 of this period's through 2026-07-13" in build_digest(data, "incident", cut)


def test_compared_is_the_total_when_nothing_is_cut(db_session):
    _seed_week(db_session)
    totals = _insight(db_session)["totals"]
    assert totals["compared"] == totals["total"] == 30 and totals["compared_to"] is None
