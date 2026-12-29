from datetime import date, datetime, timedelta

from sqlalchemy import select

from app.chat_stats import run_tool, stats_brief
from app.models import TicketBatch, TicketRow, User
from app.ticket_insights import build_insight_with_cut
from app.ticket_store import TicketFilters
from tests.conftest import make_user

WEEK = (date(2026, 7, 6), date(2026, 7, 12))  # Week 28, Mon-Sun


def _seed(db, rows):
    """rows: (dataset, number, opened, topic, kind, extra fields dict)."""
    user = db.scalar(select(User)) or make_user(db, "seed@example.com")
    batches: dict[str, TicketBatch] = {}
    for dataset, number, opened, topic, kind, extra in rows:
        if dataset not in batches:
            batch = TicketBatch(
                filename=f"{dataset}.xlsx", dataset=dataset, row_count=0, uploaded_by_id=user.id,
            )
            db.add(batch)
            db.flush()
            batches[dataset] = batch
        fields = dict(state="Open", description="", team="", application="", department="",
                      priority="")
        fields.update(extra)
        db.add(TicketRow(batch_id=batches[dataset].id, number=number, opened=opened,
                         topic=topic, kind=kind, **fields))
    db.commit()


def _at(day, hour):
    return datetime.combine(day, datetime.min.time()) + timedelta(hours=hour)


def _row(number, day, hour, topic, kind, resolved_after=None, **extra):
    opened = _at(day, hour)
    if resolved_after is not None:
        extra["resolved_at"] = opened + timedelta(hours=resolved_after)
    return ("incident", number, opened, topic, kind, extra)


def _seed_week(db):
    """A week of incidents: 10 tickets, 5 open, mixing Printer/Email/Wifi/Software topics so
    the summary and list tools have something to narrow and resolution hours to measure."""
    mon, tue, wed, thu, fri = (WEEK[0] + timedelta(days=i) for i in range(5))
    rows = [
        _row("INC1000", mon, 9, "Printer", "Issue",
             application="Printer", team="Desk", department="HR", priority="P3", state="Open"),
        _row("INC1001", mon, 10, "Printer", "Enquiry", resolved_after=2,
             application="Printer", team="Desk", department="HR", priority="P4", state="Closed"),
        _row("INC1002", tue, 9, "Email", "Issue",
             application="Outlook", team="Messaging", department="Finance", priority="P2",
             state="Open"),
        _row("INC1003", tue, 11, "Email", "Issue", resolved_after=3,
             application="Outlook", team="Messaging", department="Finance", priority="P2",
             state="Resolved"),
        _row("INC1004", wed, 9, "Wifi", "Issue",
             application="Network", team="Network", department="HR", priority="P3",
             state="Open"),
        _row("INC1005", wed, 13, "Wifi", "Enquiry", resolved_after=1,
             application="Network", team="Network", department="HR", priority="P4",
             state="Closed"),
        _row("INC1006", thu, 9, "Software", "Issue",
             application="Tableau", team="Desk", department="HR", priority="P2",
             state="Cancelled"),
        _row("INC1007", thu, 14, "Software", "Enquiry",
             application="Tableau", team="Desk", department="HR", priority="P4", state="Open"),
        _row("INC1008", fri, 9, "Printer", "Issue",
             application="Printer", team="Desk", department="HR", priority="P3", state="Open"),
        _row("INC1009", fri, 15, "Email", "Issue", resolved_after=4,
             application="Outlook", team="Messaging", department="Finance", priority="P2",
             state="Closed"),
    ]
    _seed(db, rows)


def test_summary_matches_the_analyser_for_the_same_inputs(db_session):
    _seed_week(db_session)
    out = run_tool(db_session, "ticket_summary", {"date_from": "2026-07-06", "date_to": "2026-07-12"})
    data, _ = build_insight_with_cut(db_session, "", date(2026, 7, 6), date(2026, 7, 12), "prev",
                                     "hide", TicketFilters())
    assert out["totals"]["total"] == data["totals"]["total"]
    assert out["totals"]["open"] == data["totals"]["open"]
    assert [r["label"] for r in out["topics"]] == [r["label"] for r in data["topics"][:10]]
    assert out["resolution"]["median_hours"] == data["resolution"]["median_hours"]


def test_summary_follow_up_narrows_to_several_topics_and_open(db_session):
    _seed_week(db_session)
    out = run_tool(db_session, "ticket_summary", {"date_from": "2026-07-06", "date_to": "2026-07-12",
                                                  "topics": ["Printer", "Email"], "open_only": True})
    assert out["totals"]["total"] == 3  # open Printer: INC1000, INC1008; open Email: INC1002


def test_list_returns_open_tickets_with_numbers(db_session):
    _seed_week(db_session)
    out = run_tool(db_session, "ticket_list", {"date_from": "2026-07-06", "date_to": "2026-07-12",
                                               "open_only": True})
    assert out["total"] == 5 and all(r["number"].startswith("INC") for r in out["rows"])
    assert "caller" not in out["rows"][0]


def test_unknown_label_is_an_error_with_close_matches(db_session):
    _seed_week(db_session)
    out = run_tool(db_session, "ticket_summary", {"date_from": "2026-07-06", "date_to": "2026-07-12",
                                                  "topics": ["Printers"]})
    assert "Printer" in out["error"]


def test_bad_input_is_an_error_not_an_exception(db_session):
    assert "error" in run_tool(db_session, "ticket_summary", {"date_from": "2026-07-12", "date_to": "2026-07-06"})
    assert "error" in run_tool(db_session, "ticket_summary", {"date_from": "yesterday"})
    assert "error" in run_tool(db_session, "nope", {})


def test_brief_names_today_and_the_week_rule(db_session):
    text = stats_brief(db_session, date(2026, 11, 10))
    assert "Tuesday 10 Nov 2026" in text and "Monday to Sunday" in text and "general knowledge" in text


WEEK_RANGE = {"date_from": "2026-07-06", "date_to": "2026-07-12"}


def test_list_drops_whole_rows_to_fit_the_tool_result_budget(db_session):
    import json

    from app.ai import chat

    day = WEEK[0]
    _seed(db_session, [_row(f"INC2{i:03d}", day, 9, "Printer", "Issue", application="Printer", team="Desk",
                            description="Printer jams on every page " + "x" * 200)
                       for i in range(60)])
    out = run_tool(db_session, "ticket_list", {**WEEK_RANGE, "limit": 50})
    text = json.dumps(out)
    assert len(text) <= chat.MAX_TOOL_RESULT and chat._tool_result(out) == text  # whole JSON, no backstop cut
    assert out["truncated"] is True and out["rows_shown"] == len(out["rows"]) < 50
    assert out["total"] == 60


def test_a_short_list_is_not_truncated(db_session):
    _seed_week(db_session)
    out = run_tool(db_session, "ticket_list", WEEK_RANGE)
    assert out["truncated"] is False and out["rows_shown"] == len(out["rows"]) == 10


def test_unknown_arguments_are_errors_naming_the_field(db_session):
    _seed_week(db_session)
    assert "topic" in run_tool(db_session, "ticket_summary", {**WEEK_RANGE, "topic": "Printer"})["error"]
    assert "state" in run_tool(db_session, "ticket_list", {**WEEK_RANGE, "state": "Open"})["error"]


def test_unknown_team_department_and_priority_are_errors_with_close_matches(db_session):
    _seed_week(db_session)
    out = run_tool(db_session, "ticket_summary", {**WEEK_RANGE, "team": "Desktop"})
    assert out == {"error": "Unknown team 'Desktop'. Close matches: Desk"}
    assert run_tool(db_session, "ticket_list", {**WEEK_RANGE, "department": "HRS"})["error"].startswith(
        "Unknown department 'HRS'. Close matches: HR")
    assert run_tool(db_session, "ticket_summary", {**WEEK_RANGE, "priority": "P5"})["error"].startswith(
        "Unknown priority 'P5'.")
    assert run_tool(db_session, "ticket_summary", {**WEEK_RANGE, "team": "Desk"})["totals"]["total"] == 5


def _seed_accounts(db):
    """The week plus two Accounts & Access tickets, so there are two families."""
    _seed_week(db)
    _seed(db, [_row("INC3000", WEEK[0], 11, "Account or Password", "Issue"),
               _row("INC3001", WEEK[0], 12, "Access Rights", "Issue")])


def test_family_narrows_and_summary_ranks_families(db_session):
    _seed_accounts(db_session)
    out = run_tool(db_session, "ticket_summary", {**WEEK_RANGE, "family": "Accounts & Access"})
    assert out["totals"]["total"] == 2
    every = run_tool(db_session, "ticket_summary", WEEK_RANGE)
    assert [(r["label"], r["count"]) for r in every["families"]] == [("Other topics", 10), ("Accounts & Access", 2)]
    listed = run_tool(db_session, "ticket_list", {**WEEK_RANGE, "family": "Accounts & Access"})
    assert sorted(r["number"] for r in listed["rows"]) == ["INC3000", "INC3001"]
    bad = run_tool(db_session, "ticket_summary", {**WEEK_RANGE, "family": "Accounts"})
    assert bad == {"error": "Unknown family 'Accounts'. Close matches: Accounts & Access"}


def test_summary_carries_the_comparison_base_and_coverage(db_session):
    _seed_week(db_session)
    _seed(db_session, [_row("INC4000", date(2026, 7, 1), 9, "Printer", "Issue")])  # the week before
    out = run_tool(db_session, "ticket_summary", WEEK_RANGE)
    data, cut = build_insight_with_cut(db_session, "", date(2026, 7, 6), date(2026, 7, 12), "prev",
                                       "hide", TicketFilters())
    totals = data["totals"]
    assert out["totals"]["prev_total"] == totals["prev"]["total"] == 1
    assert out["totals"]["change"] == totals["delta"]["total"] == 9
    for key in ("prev_from", "prev_to", "compared", "compared_to"):
        assert out["totals"][key] == totals[key]
    assert out["period"]["cut"] == (cut.isoformat() if cut else None)
    assert out["period"]["partial"] == data["period"]["partial"]
    assert out["period"]["data_through"] == data["period"]["data_through"]
    assert out["period"]["data_from"] == "2026-07-01"


def test_a_period_before_the_data_starts_is_told_apart_from_zero_tickets(db_session):
    _seed_week(db_session)
    out = run_tool(db_session, "ticket_summary", {"date_from": "2026-06-01", "date_to": "2026-06-07"})
    assert out["totals"]["total"] == 0 and out["period"]["data_from"] == "2026-07-06"


def test_brief_gives_the_date_ranges_and_the_figures_rules(db_session):
    text = stats_brief(db_session, date(2026, 11, 10))  # a Tuesday
    assert "today: 2026-11-10 to 2026-11-10" in text
    assert "this week so far: 2026-11-09 to 2026-11-10" in text
    assert "last week: 2026-11-02 to 2026-11-08" in text
    assert "this month so far: 2026-11-01 to 2026-11-10" in text
    assert "last month: 2026-10-01 to 2026-10-31" in text
    assert "the tool results are the sources" in text
    assert "the ticket data doesn't record that" in text
    assert "based on general knowledge, not our records" in text
    assert "call the tool again" in text and "exact dates and filters" in text


def test_brief_last_month_crosses_the_year(db_session):
    text = stats_brief(db_session, date(2027, 1, 4))  # a Monday
    assert "last month: 2026-12-01 to 2026-12-31" in text
    assert "last week: 2026-12-28 to 2027-01-03" in text and "this week so far: 2027-01-04 to 2027-01-04" in text
