from datetime import date
from types import SimpleNamespace as NS

import pytest

from app import org_profile, starter
from app.org_profile import get_profile
from app.routes.ticket_reports import _context_label
from tests.ticket_fixtures import ROWS, _make_interaction_xlsx, _make_xlsx, upload

# Incidents: week 23 (Mon 1 – Sun 7 Jun 2026) plus two tickets the week before.
WEEK_ROWS = [
    ["INC101", "01/06/2026 09:00:00", "Ann", "HR", "IT Systems", "", "",
     "Printer jammed on level 3", "Closed", "IT", ""],
    ["INC102", "02/06/2026 10:00:00", "Ben", "HR", "IT Systems", "", "",
     "Printer offline again", "Closed", "Apps", ""],
    ["INC103", "03/06/2026 23:30:00", "Cat", "Finance", "IT Systems", "", "",
     "Cannot connect to the VPN from home", "Open", "IT", ""],
    ["INC104", "04/06/2026 08:00:00", "", "", "IT Systems", "Monitoring", "",
     "Ping sensor down on EMAIL01", "Closed", "NOC", ""],
    ["INC105", "05/06/2026 08:00:00", "Dee", "HR", "IT Systems", "Facilities request", "",
     "", "Closed", "Estates", ""],
    ["INC106", "07/06/2026 12:00:00", "Eve", "HR", "IT Systems", "", "",
     "", "Open", "", ""],
    ["INC090", "26/05/2026 09:00:00", "Fay", "HR", "IT Systems", "", "",
     "Printer jammed", "Closed", "IT", ""],
    ["INC091", "27/05/2026 09:00:00", "Gus", "HR", "IT Systems", "", "",
     "Printer jammed", "Closed", "IT", ""],
]
WEEK = "date_from=2026-06-01&date_to=2026-06-07"
ALERTS_CONTEXT = "Monitoring alerts, machine generated"
FACILITIES_CONTEXT = "Facilities and building"
RESOLVED = "{incident}: {n} of {total} ({pct}%) were assigned to and resolved by {team}."


@pytest.fixture()
def week_data(client, engineer_headers):
    assert upload(client, engineer_headers, "inc.xlsx", _make_xlsx(WEEK_ROWS)).status_code == 201


def _report(client, headers, query=WEEK):
    r = client.get(f"/api/tickets/report?{query}", headers=headers)
    assert r.status_code == 200, r.text
    return r.json()["data"]


class TestReport:
    def test_report_shape_and_deltas(self, client, engineer_headers, week_data):
        rep = _report(client, engineer_headers)
        assert set(rep) == {"period", "total", "prev_total", "delta_pct", "datasets", "teams",
                            "email"}
        assert rep["period"] == {
            "date_from": "2026-06-01", "date_to": "2026-06-07",
            "label": "Week 23, 1-7 Jun 2026",
            "prev_from": "2026-05-25", "prev_to": "2026-05-31",
        }
        assert (rep["total"], rep["prev_total"], rep["delta_pct"]) == (6, 2, 200.0)
        [inc] = rep["datasets"]  # no walk-ups uploaded: no empty walk-up section
        assert set(inc) == {"dataset", "label", "total", "prev", "delta_pct", "topics",
                            "context", "more_topics", "more_tickets"}
        assert (inc["dataset"], inc["label"]) == ("incident", "Incidents")
        assert (inc["total"], inc["prev"], inc["delta_pct"]) == (6, 2, 200.0)
        assert inc["topics"] == [
            {"label": "Printer Issue", "count": 2,
             "teams": [{"label": "Apps", "count": 1}, {"label": "IT", "count": 1}]},
            {"label": "VPN or Remote Access", "count": 1, "teams": [{"label": "IT", "count": 1}]},
        ]
        assert inc["context"] == [{"label": FACILITIES_CONTEXT, "count": 1},
                                  {"label": ALERTS_CONTEXT, "count": 1}]
        assert (inc["more_topics"], inc["more_tickets"]) == (1, 1)  # Unclassified row
        assert rep["teams"] == [
            {"label": "IT", "count": 2}, {"label": "Apps", "count": 1},
            {"label": "Estates", "count": 1}, {"label": "NOC", "count": 1},
            {"label": "Unassigned", "count": 1},
        ]
        assert rep["email"]["subject"] == "Management Weekly Update, 01 to 07 Jun 2026"

    def test_teams_filter_applies_to_both_periods(self, client, engineer_headers, week_data):
        rep = _report(client, engineer_headers, WEEK + "&teams=IT")
        assert (rep["total"], rep["prev_total"], rep["delta_pct"]) == (2, 2, 0.0)
        assert rep["teams"] == [{"label": "IT", "count": 2}]
        rep = _report(client, engineer_headers, WEEK + "&teams=Apps,Unassigned")
        assert rep["total"] == 2
        assert rep["delta_pct"] is None  # nothing to compare with: never a fake +100%

    def test_empty_period_is_a_report_not_an_error(self, client, engineer_headers, week_data):
        rep = _report(client, engineer_headers, "date_from=2025-01-06&date_to=2025-01-12")
        assert (rep["total"], rep["prev_total"], rep["delta_pct"]) == (0, 0, None)
        assert rep["datasets"] == [] and rep["teams"] == []
        assert rep["email"] == {"subject": "Management Weekly Update, 06 to 12 Jan 2025",
                                "body": ""}

    def test_dataset_present_when_only_previous_period_has_rows(
        self, client, engineer_headers, week_data
    ):
        rep = _report(client, engineer_headers, "date_from=2026-06-08&date_to=2026-06-14")
        [inc] = rep["datasets"]
        assert (inc["total"], inc["prev"], inc["delta_pct"]) == (0, 6, -100.0)

    def test_open_ended_period_resolves_to_data_bounds(self, client, engineer_headers, week_data):
        period = _report(client, engineer_headers, "")["period"]
        assert (period["date_from"], period["date_to"]) == ("2026-05-26", "2026-06-07")
        assert period["label"] == "All time"
        period = _report(client, engineer_headers, "date_to=2026-06-03")["period"]
        assert (period["date_from"], period["label"]) == ("2026-05-26", "Until 3 Jun 2026")
        period = _report(client, engineer_headers, "date_from=2026-06-02")["period"]
        assert (period["date_to"], period["label"]) == ("2026-06-07", "From 2 Jun 2026")

    def test_month_period_compares_with_previous_month(self, client, engineer_headers, week_data):
        period = _report(client, engineer_headers, "date_from=2026-06-01&date_to=2026-06-30")[
            "period"]
        assert period["label"] == "Jun 2026"
        assert (period["prev_from"], period["prev_to"]) == ("2026-05-01", "2026-05-31")

    def test_bad_dates_and_auth(self, client, engineer_headers):
        url = "/api/tickets/report"
        assert client.get(url + "?date_to=junk", headers=engineer_headers).status_code == 400
        assert client.get(url + "?date_from=2026-06-07&date_to=2026-06-01",
                          headers=engineer_headers).status_code == 400
        assert client.get(url).status_code == 401
        assert client.get(url, headers=engineer_headers).status_code == 404  # no data at all

    def test_category_fallbacks_are_not_context(self, client, engineer_headers, week_data):
        """Context is exactly taxonomy topic_class == 'context', the same set the
        Insight counts: facilities-sounding category fallbacks stay in the 'more' rows."""
        furniture = [["INC107", "05/06/2026 09:00:00", "Hal", "HR", "IT Systems",
                     "Decorating", "", "", "Open", "Vendors", ""]]
        assert upload(client, engineer_headers, "inc2.xlsx",
                      _make_xlsx(WEEK_ROWS + furniture)).status_code == 201
        [inc] = _report(client, engineer_headers)["datasets"]
        assert inc["context"] == [{"label": FACILITIES_CONTEXT, "count": 1},
                                  {"label": ALERTS_CONTEXT, "count": 1}]
        assert (inc["more_topics"], inc["more_tickets"]) == (2, 2)
        r = client.get(f"/api/tickets/weekly-email?{WEEK}", headers=engineer_headers)
        assert "Incidents: 7, of which 5 were IT requests. The others are monitoring alerts or facilities." in (
            r.json()["data"]["body"])

    def test_is_context_is_the_taxonomy_class(self):
        from app.ticket_taxonomy import context_topics
        from app.weekly_email import is_context

        assert all(is_context(t) for t in context_topics())
        for fallback in ("Building Issue (from category)", "Alerts (from category)",
                         "Decorating (from category)", "General Issue"):
            assert not is_context(fallback)

    def test_report_top_topic_matches_insight(self, client, engineer_headers, week_data):
        """Same week, same answer: the report's top demand topic is the Insight's top topic
        with noise hidden, even when alerts outnumber it."""
        alerts = [[f"INC2{i:02d}", f"0{2 + i}/06/2026 08:00:00", "", "", "IT Systems", "Monitoring",
                   "", f"Ping sensor down on SRV{i}", "Closed", "NOC", ""] for i in range(4)]
        assert upload(client, engineer_headers, "alerts.xlsx", _make_xlsx(alerts)).status_code == 201
        [inc] = _report(client, engineer_headers)["datasets"]
        r = client.get(f"/api/tickets/insight?scope=incident&noise=hide&{WEEK}",
                       headers=engineer_headers)
        assert r.status_code == 200, r.text
        insight = r.json()["data"]
        assert insight["topics"][0]["label"] == inc["topics"][0]["label"]
        assert inc["topics"][0]["label"] == "Printer Issue"
        assert insight["totals"]["total"] + insight["totals"]["hidden"] == inc["total"] == 10
        shown = client.get(f"/api/tickets/insight?scope=incident&noise=show&{WEEK}",
                           headers=engineer_headers).json()["data"]
        assert shown["topics"][0]["label"] != "Printer Issue"  # alerts lead

    def test_email_numbers_match_report(self, client, engineer_headers, week_data):
        rep = _report(client, engineer_headers)
        r = client.get(f"/api/tickets/weekly-email?{WEEK}", headers=engineer_headers)
        assert r.json()["data"] == rep["email"]
        body = rep["email"]["body"]
        assert f"Volumes: {rep['total']} Incidents." in body
        assert "Incidents: 6, of which 4 were IT requests." in body


class TestMobileSummary:
    def test_mobile_summary_png_and_filters(self, client, engineer_headers):
        upload(client, engineer_headers)
        url = "/api/tickets/mobile-summary"
        r = client.get(url, headers=engineer_headers)
        assert r.status_code == 200, r.text
        assert r.headers["content-type"] == "image/png"
        assert r.content[:8] == b"\x89PNG\r\n\x1a\n"

        assert client.get(url + "?teams=IT", headers=engineer_headers).status_code == 200
        assert client.get(url + "?teams=Apps", headers=engineer_headers).status_code == 404
        assert client.get(url + "?date_to=2025-01-01", headers=engineer_headers).status_code == 404
        assert client.get(url + "?date_to=junk", headers=engineer_headers).status_code == 400

    def test_png_is_png_with_period_filename(self, client, engineer_headers, week_data):
        r = client.get(f"/api/tickets/mobile-summary?{WEEK}", headers=engineer_headers)
        assert r.status_code == 200, r.text
        assert r.content[:8] == b"\x89PNG\r\n\x1a\n"
        assert r.headers["content-disposition"] == (
            'attachment; filename="it_ticket_summary_2026-06-01_2026-06-07.png"'
        )

    def test_png_totals_reconcile(self, client, db_session, week_data):
        from app.mobile_png import summary_layout
        from app.routes.ticket_reports import build_report

        rep = build_report(db_session, date(2026, 6, 1), date(2026, 6, 7), [])
        layout = summary_layout(rep)
        kpi_total = layout["kpis"][0]["value"]
        assert kpi_total == rep["total"] == 6
        assert sum(k["value"] for k in layout["kpis"][1:]) == kpi_total
        assert sum(t["count"] for t in rep["teams"]) == kpi_total  # context rows included
        assert layout["teams"] == ["IT 2", "Apps 1", "Estates 1", "NOC 1", "Unassigned 1"]
        [section] = layout["sections"]
        shown = sum(r["count"] for r in section["rows"])
        assert shown + rep["datasets"][0]["more_tickets"] == section["total"] == kpi_total
        context = [r for r in section["rows"] if r["context"]]
        assert {r["label"] for r in context} == {ALERTS_CONTEXT, FACILITIES_CONTEXT}
        assert all("for comparison only" in r["pills"] for r in context)
        assert layout["teams_note"] == (
            "Includes the 2 alerts and facilities tickets shown for comparison")

    def test_png_layout_formats_thousands_and_deltas(self):
        from app.mobile_png import summary_layout

        rep = {
            "period": {"date_from": "2026-06-01", "date_to": "2026-06-07",
                       "label": "Week 23, 1-7 Jun 2026",
                       "prev_from": "2026-05-25", "prev_to": "2026-05-31"},
            "total": 12345, "prev_total": 10000, "delta_pct": 23.5,
            "datasets": [{"dataset": "incident", "label": "Incidents", "total": 12345,
                          "prev": 0, "delta_pct": None, "context": [],
                          "topics": [{"label": "Printer Issue", "count": 12000,
                                      "teams": [{"label": "IT", "count": 12000}]}],
                          "more_topics": 3, "more_tickets": 345}],
            "teams": [{"label": "IT", "count": 12345}],
            "email": {"subject": "", "body": ""},
        }
        layout = summary_layout(rep)
        assert layout["subtitle"] == "Week 23, 1-7 Jun 2026, 12,345 tickets"
        assert layout["kpis"][0]["delta"] == {"text": "+23.5% vs previous week", "up": True}
        assert layout["kpis"][1]["delta"] is None
        assert layout["sections"][0]["title"] == "Incidents (12,345)"
        assert layout["sections"][0]["rows"][0]["pills"] == ["IT 12,000"]
        assert layout["sections"][0]["more"] == "plus 345 more across 3 smaller topics"
        assert layout["teams"] == ["IT 12,345"]

    def test_png_delta_text_is_signed(self):
        from app.mobile_png import _delta

        assert _delta(23.5, "previous week") == {"text": "+23.5% vs previous week", "up": True}
        assert _delta(-8.5, "previous week") == {"text": "-8.5% vs previous week",
                                                 "up": False}
        assert _delta(-40.0, "previous month")["text"] == "-40% vs previous month"
        assert _delta(1234.0, "previous period")["text"] == "+1,234% vs previous period"
        assert _delta(0, "previous week") == {"text": "No change vs previous week", "up": None}
        assert _delta(None, "previous week") is None


def test_only_the_alert_topic_itself_is_labelled_as_alerts():
    """Not every topic with "monitoring" in its name, such as one left out in Admin."""
    assert _context_label("Monitoring Alert") == ALERTS_CONTEXT
    assert _context_label("Monitoring of buildings") == FACILITIES_CONTEXT


class TestWeeklyEmail:
    @pytest.fixture()
    def resolved(self, monkeypatch):
        """A pack that says how many the team resolved; the starter leaves it out."""
        monkeypatch.setitem(starter.WEEKLY_EMAIL, "resolved", RESOLVED)

    def test_the_starter_says_nothing_about_who_resolved_them(self, client, engineer_headers):
        """A new installation's groups are not spelled like its short name: it would read 0%."""
        rows = [[*r[:9], "Service Desk L1", r[10]] for r in ROWS]
        self._upload(client, engineer_headers, "inc.xlsx", _make_xlsx(rows))
        email = client.get("/api/tickets/weekly-email", headers=engineer_headers).json()["data"]
        assert email["subject"].startswith("Management Weekly Update, ")
        assert "service load for the IT team." in email["body"]
        assert "assigned to and resolved" not in email["body"] and "(0%)" not in email["body"]
        assert "Request breakdown:\nTwo problem clusters identified:\n" in email["body"]

    def _upload(self, client, headers, name, content):
        return upload(client, headers, name, content).json()["data"]

    def test_incidents_only(self, resolved, client, engineer_headers):
        self._upload(client, engineer_headers, "inc.xlsx", _make_xlsx(ROWS))
        r = client.get("/api/tickets/weekly-email", headers=engineer_headers)
        assert r.status_code == 200, r.text
        data = r.json()["data"]
        assert "2026" in data["subject"]
        body = data["body"]
        assert body.startswith("Hello,\n\nHere is a summary of last week's service load for the IT team. "
                               "A one-page summary is attached.\n\n")
        assert "Volumes: 3 Incidents." in body
        assert "% of the requests were received on" in body
        assert "Request breakdown:" in body
        assert "Incidents: 3 of 3 (100%) were assigned to and resolved by IT." in body
        assert "were IT requests" not in body  # no alert or facilities ticket in fixture
        assert "problem cluster" in body
        assert "resolved by IT)" in body  # team name, never the engineer's name
        assert "Bob" not in body
        assert body.endswith(").\n\nThanks")  # the starter has no closing line

    def test_with_walkins(self, client, engineer_headers):
        ia = self._upload(client, engineer_headers, "walkups.xlsx", _make_interaction_xlsx())
        inc = self._upload(client, engineer_headers, "inc.xlsx", _make_xlsx(ROWS))
        assert ia["dataset"] == "interaction"
        assert inc["dataset"] == "incident"
        r = client.get("/api/tickets/weekly-email", headers=engineer_headers)
        body = r.json()["data"]["body"]
        assert "Volumes: 2 Walk-ups + 3 Incidents." in body
        assert "100% of Walk-ups were about accounts, passwords or MFA." in body
        assert "alone was 1 visits (50%, 1/day)." in body

    def test_own_line_excludes_alerts(self, resolved):
        from datetime import datetime

        from app.weekly_email import build_weekly_email

        def mk(topic, g="IT"):
            return NS(topic=topic, opened=datetime(2026, 9, 21), assignment_group=g, team=g,
                      assigned_to="", incident_type="")

        body = build_weekly_email([], [mk("Monitoring Alert"),
                                       mk("VPN Issue"), mk("VPN Issue")], get_profile())
        assert "Incidents: 3, of which 2 were IT requests." in body
        assert "Incidents: 2 of 2 (100%) were assigned to and resolved by IT." in body

    def test_email_counts_use_taxonomy_context(self, resolved):
        from datetime import datetime

        from app.weekly_email import build_weekly_email

        def mk(topic, incident_type="IT Systems", team="IT"):
            return NS(topic=topic, opened=datetime(2026, 9, 21), assignment_group=team,
                      team=team, assigned_to="", incident_type=incident_type)

        body = build_weekly_email([], [
            mk("Facilities or Building", team="Estates"),  # not 'Building'
            # a category fallback is 'fallback', never context, whatever its family
            mk("Building Issue (from category)", team="Vendors"),
            mk("Meeting Room or AV", incident_type="Building"),  # IT demand despite the type
            mk("VPN or Remote Access"),
        ], get_profile())
        assert "Incidents: 4, of which 3 were IT requests." in body
        assert "Incidents: 2 of 3 (67%) were assigned to and resolved by IT." in body

    def test_walkin_top_topic_breaks_ties_like_the_report(self):
        from datetime import datetime

        from app.weekly_email import build_weekly_email

        def mk(topic):
            return NS(topic=topic, opened=datetime(2026, 9, 21), assignment_group="", team="",
                      assigned_to="", incident_type="")

        body = build_weekly_email([mk("VPN or Remote Access"), mk("General Enquiry"),
                                   mk("General Enquiry"), mk("Account or Password")], [], get_profile())
        assert "Account or Password alone was 1 visits (25%, 1/day)." in body

    def test_filters_and_errors(self, client, engineer_headers):
        self._upload(client, engineer_headers, "inc.xlsx", _make_xlsx(ROWS))
        url = "/api/tickets/weekly-email"
        assert client.get(url + "?teams=Apps", headers=engineer_headers).status_code == 404
        assert client.get(url + "?date_to=2025-01-01", headers=engineer_headers).status_code == 404

    def test_the_names_are_the_organisations_own(self, resolved, monkeypatch, client, admin_headers):
        """The recipient, the team and the names of the two kinds of ticket, as set in Admin; the
        report that was read before the change does not stay."""
        self._upload(client, admin_headers, "walkups.xlsx", _make_interaction_xlsx())
        self._upload(client, admin_headers, "inc.xlsx", _make_xlsx(ROWS))
        monkeypatch.setattr(org_profile, "_profile", None)
        url = "/api/tickets/report"
        assert client.get(url, headers=admin_headers).json()["data"]["email"]["body"].startswith("Hello,\n")
        saved = client.patch("/api/settings", headers=admin_headers, json={
            "short_name": "Tech {Desk}", "weekly_recipient": "Director", "weekly_label": "Friday update",
            "dataset_labels": {"interaction": "Counter visits", "incident": "Tickets"}})
        assert saved.status_code == 200, saved.text
        rep = client.get(url, headers=admin_headers).json()["data"]
        body = rep["email"]["body"]
        assert rep["email"]["subject"].startswith("Friday update, ")
        assert body.startswith("Director,\n")
        assert "service load for the Tech {Desk} team." in body
        assert "Volumes: 2 Counter visits + 3 Tickets." in body
        assert "Tickets: 0 of 3 (0%) were assigned to and resolved by Tech {Desk}." in body
        assert {ds["label"] for ds in rep["datasets"]} == {"Counter visits", "Tickets"}
        picture = client.get("/api/tickets/mobile-summary", headers=admin_headers)
        assert 'filename="tech_desk_ticket_summary_' in picture.headers["content-disposition"]

    def test_an_empty_week_has_an_email_without_figures(self):
        from app.weekly_email import build_weekly_email

        body = build_weekly_email([], [], get_profile())
        assert body.startswith("Hello,\n\n") and body.endswith("Request breakdown:\n\nThanks")
