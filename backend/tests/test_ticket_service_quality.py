"""Survey uploads, the bookmark's backfill plan and the Trends service-quality block."""

import io
from datetime import date, datetime, timedelta

import openpyxl
from sqlalchemy import select

from app.models import SurveyResult, TicketBackfill
from app.ticket_backfill import MAX_JOBS, months_between, plan
from app.ticket_store import TicketFilters
from app.ticket_insights import build_insight
from tests.test_ticket_insights import _rows, _seed
from tests.ticket_fixtures import XLSX, _make_interaction_xlsx, upload

SURVEY_HEADER = ["Instance", "Instance.Trigger ID", "Instance.Taken on", "Instance.Metric type",
                 "Metric", "Metric.Min", "Metric.Max", "Actual value"]
Q = "How satisfied are you with the service?"


def _survey_xlsx(rows, header=SURVEY_HEADER):
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.append(header)
    for r in rows:
        ws.append(r)
    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return buf


def _answer(n, value, day="03/09/2026 10:00:00", q=Q, low=1, high=5):
    return [f"AINST{n:04d}", f"INC{n:04d}", day, "IT Satisfaction", q, low, high, value]


# ---------- survey uploads ----------


def test_survey_export_is_saved_and_a_resend_replaces_it(client, engineer_headers, db_session):
    rows = [_answer(1, 5), _answer(2, 4), _answer(3, -1)]  # -1: a text answer, not a score
    res = upload(client, engineer_headers, "servicenow-survey-since-2026-09-01.xlsx", _survey_xlsx(rows))
    assert res.status_code == 201, res.text
    receipt = res.json()["data"]["receipt"]
    assert (receipt["dataset"], receipt["rows"], receipt["new"], receipt["updated"]) == ("survey", 2, 2, 0)
    res = upload(client, engineer_headers, "again.xlsx", _survey_xlsx([_answer(1, 2)]))
    assert res.json()["data"]["receipt"]["updated"] == 1
    saved = {r.instance: r for r in db_session.scalars(select(SurveyResult))}
    assert saved["AINST0001"].value == 2 and saved["AINST0001"].ticket == "INC0001"
    res = upload(client, engineer_headers, "doc-id.xlsx", _survey_xlsx([[*_answer(7, 4)[:1], "Incident: INC0012399", *_answer(7, 4)[2:]]]))
    assert db_session.scalar(select(SurveyResult).where(SurveyResult.instance == "AINST0007")).ticket == "INC0012399"
    assert (saved["AINST0002"].low, saved["AINST0002"].high) == (1, 5)
    assert saved["AINST0002"].taken_at.replace(tzinfo=None) == datetime(2026, 9, 3, 10)


def test_survey_headers_are_matched_loosely(client, engineer_headers, db_session):
    header = ["Assessment instance", "Trigger ID", "Taken on", "Metric", "Actual value"]
    res = upload(client, engineer_headers, "s.xlsx", _survey_xlsx([["AINST9", "IMS9", "03/09/2026 10:00:00", Q, 3]], header))
    assert res.json()["data"]["receipt"]["dataset"] == "survey"
    row = db_session.scalar(select(SurveyResult))
    assert (row.ticket, row.low, row.high) == ("IMS9", None, None)


def test_ticket_exports_still_upload_as_tickets(client, engineer_headers):
    res = upload(client, engineer_headers, "w.xlsx", _make_interaction_xlsx())
    assert res.json()["data"]["receipt"]["dataset"] == "interaction"


# ---------- backfill plan ----------


def test_months_between_spans_year_ends():
    assert months_between(date(2025, 11, 20), date(2026, 2, 3)) == ["2025-11", "2025-12", "2026-01", "2026-02"]


def test_plan_asks_newest_months_first_and_skips_the_current_month(db_session):
    _seed(db_session, _rows(2, date(2026, 8, 5)) + _rows(2, date(2026, 10, 2)))
    jobs = plan(db_session, date(2026, 10, 30))["jobs"]
    # survey months first (small and quick), then ticket months, each newest first
    assert [(j["dataset"], j["month"]) for j in jobs] == [
        ("survey", "2026-10"), ("survey", "2026-09"), ("survey", "2026-08"),
        ("incident", "2026-09"), ("interaction", "2026-09"), ("incident", "2026-08"), ("interaction", "2026-08")]
    assert jobs[3] == {"dataset": "incident", "table": "incident", "month": "2026-09",
                       "from": "2026-09-01", "to": "2026-10-01"}
    assert all(j["month"] != "2026-10" for j in jobs if j["dataset"] != "survey")
    survey = [j for j in jobs if j["dataset"] == "survey"]
    assert survey[0]["table"] == "asmt_metric_result"


def test_plan_skips_months_already_complete_or_done(db_session):
    timed = {"closed_at": datetime(2026, 8, 6, 9)}
    # 31 Aug and 1 Sep: no coverage gap between them
    _seed(db_session, _rows(2, date(2026, 8, 31), **timed) + _rows(2, date(2026, 9, 1), prefix="s"))
    db_session.add(TicketBackfill(dataset="survey", month="2026-09", rows=0))
    db_session.commit()
    wanted = {(j["dataset"], j["month"]) for j in plan(db_session, date(2026, 10, 30))["jobs"]}
    assert ("incident", "2026-09") in wanted and ("incident", "2026-08") not in wanted
    assert ("survey", "2026-09") not in wanted and ("survey", "2026-08") in wanted


def test_plan_asks_every_survey_month_but_caps_ticket_months(db_session):
    _seed(db_session, _rows(1, date(2024, 1, 5)))
    out = plan(db_session, date(2026, 10, 30))
    by = [j["dataset"] for j in out["jobs"]]
    assert by.count("survey") == 34  # Jan 2024 to this month, all in one click
    assert len(by) - by.count("survey") == MAX_JOBS and out["left"] == 33 * 3 + 1


def test_whole_month_upload_marks_the_month_done(client, engineer_headers, db_session):
    res = upload(client, engineer_headers, "servicenow-interaction-month-2026-09.xlsx", _make_interaction_xlsx())
    assert res.json()["data"]["receipt"]["month"] == "2026-09"
    assert db_session.get(TicketBackfill, ("interaction", "2026-09")).rows == 2
    res = client.get("/api/tickets/backfill", headers=engineer_headers)
    assert ("interaction", "2026-09") not in {(j["dataset"], j["month"]) for j in res.json()["data"]["jobs"]}


def test_a_misnamed_file_never_closes_a_month(client, engineer_headers, db_session):
    # walk-ups named as incidents, and walk-ups of 22 Sep named as August: both upload, neither counts
    for name in ("servicenow-incident-month-2026-09.xlsx", "servicenow-interaction-month-2026-08.xlsx"):
        res = upload(client, engineer_headers, name, _make_interaction_xlsx())
        assert res.status_code == 201 and res.json()["data"]["receipt"]["month"] is None
    assert db_session.scalar(select(TicketBackfill)) is None


def test_an_empty_survey_month_is_done(client, engineer_headers, db_session):
    res = upload(client, engineer_headers, "servicenow-survey-month-2025-02.xlsx", _survey_xlsx([]))
    assert res.json()["data"]["receipt"]["month"] == "2025-02"


def test_backfill_needs_a_sign_in(client):
    assert client.get("/api/tickets/backfill").status_code == 401


# ---------- service quality ----------

SEPT = (date(2026, 9, 1), date(2026, 9, 30))


def _service(db, scope=""):
    return build_insight(db, scope, *SEPT, "prev", "hide", TicketFilters(), today=date(2026, 10, 30))["service"]


def test_walkups_helped_counts_closed_complete_of_the_ended(db_session):
    day = date(2026, 9, 3)
    _seed(db_session, _rows(8, day, dataset="interaction", state="Closed Complete")
          + _rows(2, day, dataset="interaction", prefix="ab", state="Closed Abandoned")
          + _rows(3, day, dataset="interaction", prefix="op", state="On Hold"))
    helped = _service(db_session)["walkups_helped"]
    assert (helped["pct"], helped["count"]) == (80.0, 10)


def test_resolved_within_three_days_uses_incident_times_only(db_session):
    day = date(2026, 9, 3)
    opened = datetime.combine(day, datetime.min.time()) + timedelta(hours=9)
    fast = {"resolved_at": opened + timedelta(hours=10)}
    slow = {"resolved_at": opened + timedelta(days=5)}
    _seed(db_session, _rows(6, day, **fast) + _rows(2, day, prefix="sl", **slow)
          + _rows(2, day, prefix="nt")  # closed, no time yet
          + _rows(5, day, dataset="interaction", prefix="w", state="Closed Complete",
                  closed_at=opened + timedelta(minutes=9)))
    data = build_insight(db_session, "", *SEPT, "prev", "hide", TicketFilters(), today=date(2026, 10, 30))
    fast3 = data["service"]["resolved_3d"]
    assert (fast3["pct"], fast3["count"], fast3["untimed"]) == (75.0, 8, 2)
    assert data["resolution"]["count"] == 8  # walk-up minutes never join time to resolve
    keys = [p["key"] for p in data["service"]["series"]]
    assert keys == [p["key"] for p in data["series"]]  # one value per bucket of the series
    assert next(p for p in data["service"]["series"] if p["key"] == "2026-09-03")["resolved_3d_pct"] == 75.0


def test_small_samples_give_no_percentage(db_session):
    _seed(db_session, _rows(3, date(2026, 9, 3), dataset="interaction", state="Closed Complete"))
    assert _service(db_session)["walkups_helped"]["pct"] is None


def test_csat_scores_on_the_question_scale_and_compares(db_session):
    def add(n, value, taken, low=1.0, high=5.0, q=Q):
        db_session.add(SurveyResult(instance=f"A{n}", question=q, value=value, low=low, high=high,
                                    taken_at=taken, ticket=f"INC{n}"))
    for i in range(4):
        add(i, 5, datetime(2026, 9, 10))  # 100 each
    add(9, 3, datetime(2026, 9, 11))  # 50
    for i in range(5):
        add(20 + i, 1, datetime(2026, 8, 10))  # the comparison: 0 each
    db_session.commit()
    csat = _service(db_session)["csat"]
    assert (csat["pct"], csat["responses"], csat["prev_pct"], csat["prev_responses"]) == (90.0, 5, 0.0, 5)
    assert csat["questions"] == [{"label": Q, "responses": 5, "pct": 90.0}]


def test_csat_guesses_the_scale_when_the_export_lacks_it(db_session):
    for i, v in enumerate([5, 4, 4, 5, 1]):
        db_session.add(SurveyResult(instance=f"A{i}", question=Q, value=v, taken_at=datetime(2026, 9, 10)))
    db_session.commit()
    assert _service(db_session)["csat"]["pct"] == 70.0  # on 1-5: 100, 75, 75, 100, 0


