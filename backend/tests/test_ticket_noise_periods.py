"""Hide alerts everywhere (noise=hide), short-period comparisons, month labels, the one
rounding rule and the concise built-in narrative."""

from datetime import date, datetime, timedelta

import pytest

from app.routes.ticket_insight import local_summary
from app.ticket_insights import build_insight
from app.ticket_periods import buckets, comparison, delta_pct, pct_text, round1
from app.ticket_store import TicketFilters
from tests.test_ticket_insights import _rows, _seed

pytestmark = pytest.mark.usefixtures("_plus_eight_from_april")  # its dates and hours are written for them
ALERT = "Monitoring Alert"
FACILITIES = "Facilities or Building"
WEEK = (date(2026, 7, 6), date(2026, 7, 12))
TODAY = date(2026, 10, 3)
BASE = "/api/tickets"


def _insight(db, span=WEEK, noise="hide", filters=None, compare="prev"):
    return build_insight(db, "", span[0], span[1], compare, noise,
                         filters or TicketFilters(), today=TODAY)


def _night(n, day, topic, prefix, caller="noc"):
    """n alerts at 03:00 on day from one caller (alerts storm at night)."""
    at = datetime.combine(day, datetime.min.time()) + timedelta(hours=3)
    return [("incident", f"{prefix}-{i}", at, topic, "Issue",
             {"caller": caller, "resolved_at": at + timedelta(hours=100)}) for i in range(n)]


def _seed_mixed(db):
    tue = date(2026, 7, 7)
    rows = _rows(3, tue, resolved_at=datetime(2026, 7, 7, 10))  # 09:00, 1 h to resolve
    rows += _rows(1, tue, topic="General Issue")  # fallback stays in totals
    rows += _night(5, date(2026, 7, 11), ALERT, "alert")  # Saturday 03:00
    rows += _night(1, date(2026, 7, 8), FACILITIES, "facilities")
    rows += _night(4, date(2026, 6, 30), ALERT, "older")  # comparison week
    rows += _rows(2, date(2026, 6, 30), prefix="prev")
    _seed(db, rows)


# ---------- (a) noise=hide removes context tickets from the whole insight ----------


def test_hide_excludes_context_from_totals_series_heatmap_and_repeat(db_session):
    _seed_mixed(db_session)
    data = _insight(db_session)
    totals = data["totals"]
    assert totals["total"] == 4  # 3 printer + 1 fallback; 6 alerts/facilities left out
    assert totals["by_class"] == {"demand": 3, "fallback": 1, "context": 6}
    assert totals["prev"]["total"] == 2 and totals["prev"]["by_class"]["context"] == 4
    assert totals["hidden"] == 6 and totals["prev"]["hidden"] == 4
    assert totals["delta"]["total"] == 2 and totals["delta_pct"]["total"] is None  # base < 20
    assert sum(p["total"] for p in data["series"]) == 4
    assert [p["total"] for p in data["series"]][5] == 0  # the Saturday storm is gone
    assert data["heatmap"]["max"] == 4 and data["heatmap"]["cells"][5][3] == 0
    assert data["repeat"]["tickets"] == 0  # the alert caller repeats, but is hidden
    assert data["resolution"]["median_hours"] == 1.0
    assert all(r["label"] not in (ALERT, FACILITIES) for r in data["topics"])
    assert data["quality"]["context"] == 6
    assert sum(p["total"] for p in data["spark"]) == 6  # this week and the week before


def test_show_keeps_every_ticket(db_session):
    _seed_mixed(db_session)
    data = _insight(db_session, noise="show")
    assert data["totals"]["total"] == 10
    assert data["totals"]["by_class"] == {"demand": 3, "fallback": 1, "context": 6}
    assert data["heatmap"]["cells"][5][3] == 5
    assert data["repeat"]["tickets"] == 6  # the caller had >= 2 alerts in the 30 days before
    assert {r["label"] for r in data["topics"]} >= {ALERT, FACILITIES}


def test_hide_keeps_context_the_filter_asks_for(db_session):
    _seed_mixed(db_session)
    data = _insight(db_session, filters=TicketFilters(topic=ALERT))
    assert data["totals"]["total"] == 5
    family = _insight(db_session, filters=TicketFilters(family="Facilities & Alerts"))
    assert family["totals"]["total"] == 6


def test_findings_ignore_hidden_alerts(db_session):
    _seed_mixed(db_session)
    texts = " ".join(f["text"] for f in _insight(db_session)["findings"])
    assert "Saturday" not in texts and ALERT not in texts


# ---------- (a) /rows, /facets and /download honour noise ----------


def _rows_api(client, headers, **params):
    resp = client.get(f"{BASE}/rows", headers=headers, params=params)
    assert resp.status_code == 200, resp.text
    return resp.json()


def test_rows_facets_download_hide_context_on_request(client, engineer_headers, db_session):
    _seed_mixed(db_session)
    period = {"date_from": "2026-07-06", "date_to": "2026-07-12"}
    shown = _rows_api(client, engineer_headers, **period)
    assert shown["meta"]["total"] == 10  # default show: existing callers keep their numbers
    hidden = _rows_api(client, engineer_headers, noise="hide", **period)
    assert hidden["meta"]["total"] == 4
    assert all(r["topic"] not in (ALERT, FACILITIES) for r in hidden["data"])
    asked = _rows_api(client, engineer_headers, noise="hide", topic=ALERT, **period)
    assert asked["meta"]["total"] == 5

    facets = client.get(f"{BASE}/facets", headers=engineer_headers,
                        params={"noise": "hide", **period}).json()["data"]
    assert {f["label"] for f in facets["topics"]} == {"Printer Issue", "General Issue"}
    everything = client.get(f"{BASE}/facets", headers=engineer_headers, params=period)
    assert ALERT in {f["label"] for f in everything.json()["data"]["topics"]}

    import io

    import openpyxl

    blob = client.get(f"{BASE}/download", headers=engineer_headers,
                      params={"noise": "hide", **period}).content
    sheet = openpyxl.load_workbook(io.BytesIO(blob)).active
    assert sheet.max_row == 1 + 4


@pytest.mark.parametrize("path", ["/rows", "/facets", "/download"])
def test_explore_rejects_unknown_noise(client, engineer_headers, path):
    resp = client.get(f"{BASE}{path}", headers=engineer_headers, params={"noise": "x"})
    assert resp.status_code == 400


# ---------- (b) short periods compare with the same weekdays a week earlier ----------


@pytest.mark.parametrize("span, prev", [
    ((date(2026, 10, 5), date(2026, 10, 6)), (date(2026, 9, 28), date(2026, 9, 29))),
    ((date(2026, 9, 28), date(2026, 9, 30)), (date(2026, 9, 21), date(2026, 9, 23))),
    ((date(2026, 10, 6), date(2026, 10, 6)), (date(2026, 9, 29), date(2026, 9, 29))),
    ((date(2026, 9, 28), date(2026, 10, 4)), (date(2026, 9, 21), date(2026, 9, 27))),
    ((date(2026, 7, 6), date(2026, 7, 15)), (date(2026, 6, 26), date(2026, 7, 5))),
])
def test_short_periods_shift_one_week(span, prev):
    assert comparison(span, "prev") == prev


@pytest.mark.parametrize("span, prev", [
    # this FY to date: the previous FY to the same date
    ((date(2026, 4, 1), date(2026, 10, 15)), (date(2025, 4, 1), date(2025, 10, 15))),
    # a whole FY: the previous FY
    ((date(2025, 4, 1), date(2026, 3, 31)), (date(2024, 4, 1), date(2025, 3, 31))),
    # an FY to 29 Feb compares with 28 Feb
    ((date(2027, 4, 1), date(2028, 2, 29)), (date(2026, 4, 1), date(2027, 2, 28))),
])
def test_financial_years_compare_with_the_previous_fy(span, prev):
    assert comparison(span, "prev") == prev


def test_spans_from_1_april_that_are_not_an_fy_compare_as_before():
    # two FYs: the preceding 24 months, as any whole-month span
    assert comparison((date(2024, 4, 1), date(2026, 3, 31)), "prev") == (date(2022, 4, 1), date(2024, 3, 31))
    # April alone, and April to June (a quarter, and an FY to date with the same dates): the period before
    assert comparison((date(2026, 4, 1), date(2026, 4, 30)), "prev") == (date(2026, 3, 1), date(2026, 3, 31))
    assert comparison((date(2026, 4, 1), date(2026, 6, 30)), "prev") == (date(2026, 1, 1), date(2026, 3, 31))
    # from 1 July an FY to date is no quarter: the previous FY to the same date
    assert comparison((date(2026, 4, 1), date(2026, 7, 1)), "prev") == (date(2025, 4, 1), date(2025, 7, 1))


def test_short_period_volume_finding_names_last_week(db_session):
    mon = date(2026, 7, 6)
    rows = []
    for k in range(2):
        rows += _rows(12, mon + timedelta(days=k), prefix=f"c{k}")
        rows += _rows(10, mon - timedelta(days=7 - k), prefix=f"p{k}")
    rows += _rows(1, WEEK[1], topic="Email Issue", prefix="sun")  # data through Sunday
    _seed(db_session, rows)
    data = _insight(db_session, span=(mon, mon + timedelta(days=1)))
    assert (data["period"]["prev_from"], data["period"]["prev_to"]) == ("2026-06-29", "2026-06-30")
    texts = [f["text"] for f in data["findings"]]
    assert "Tickets up 20% on the same days last week (24 vs 20)" in texts


# ---------- (c) month buckets read 'Oct 2025' ----------


def test_month_bucket_labels_carry_the_full_year():
    cells = buckets((date(2025, 10, 1), date(2026, 9, 30)), "month")
    assert [c.label for c in cells][:4] == ["Oct 2025", "Nov 2025", "Dec 2025", "Jan 2026"]


# ---------- (d) one rounding rule: half up, one decimal ----------


def test_round_half_up_everywhere():
    assert round1(12.25) == 12.3  # Python's round() gives 12.2
    assert round1(0.05) == 0.1
    assert round1(-12.25) == -12.3
    assert delta_pct(4490, 4000) == 12.3
    assert pct_text(25.0) == "25%"
    assert pct_text(11.66) == "11.7%"
    assert pct_text(1234.5) == "1,234.5%"


def test_finding_percentages_use_one_decimal(db_session):
    prev_mon = date(2026, 6, 29)
    rows = []
    for k in range(5):
        rows += _rows(12, prev_mon + timedelta(days=k), prefix=f"p{k}")
        rows += _rows(14 if k < 4 else 11, WEEK[0] + timedelta(days=k), prefix=f"c{k}")
    rows += _rows(1, WEEK[1], topic="Email Issue", prefix="sun")
    _seed(db_session, rows)
    texts = [f["text"] for f in _insight(db_session)["findings"]]
    assert "Tickets up 13.3% on the previous week (68 vs 60)" in texts
    assert "Printer Issue made up 98.5% of tickets" in texts


# ---------- (e) the built-in narrative is a short summary ----------


def test_local_summary_is_concise_and_readable(db_session):
    _seed_mixed(db_session)
    data = _insight(db_session)
    text = local_summary(data, None)
    lines = [ln for ln in text.splitlines() if ln.strip()]
    assert len(lines) <= 12
    assert "4 tickets, against the previous week (2)" in text  # no % on a base of 2
    assert "6 monitoring alerts and facilities tickets are left out" in text
    assert "Tue 7 Jul" in text  # busiest day, never an ISO date
    assert "2026-" not in text
    for banned in ("—", "–", "·", "…", "→"):
        assert banned not in text


def test_analyse_local_narrative_is_the_summary(client, engineer_headers, db_session):
    _seed_mixed(db_session)
    resp = client.post(f"{BASE}/analyse", headers=engineer_headers,
                       params={"date_from": "2026-07-06", "date_to": "2026-07-12"})
    assert resp.status_code == 200, resp.text
    text = resp.json()["data"]["analysis"]
    assert "Tickets per day" not in text and "2026-07-" not in text
    assert len([ln for ln in text.splitlines() if ln.strip()]) <= 14
