"""Ingest, data sources, gap acks and the Explore API (/rows, /explain, /facets, /download)."""

import io
from datetime import date, datetime, timezone

import openpyxl
import pytest
from sqlalchemy import select

from app import starter
from app.models import TicketBatch, TicketRow, User
from app.ticket_people import person_id
from tests.conftest import make_user
from tests.ticket_fixtures import ROWS, _make_interaction_xlsx, _make_xlsx, upload

BASE = "/api/tickets"


def _sheet(header, rows):
    """An xlsx with an arbitrary header row (ServiceNow column sets vary)."""
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.append(header)
    for r in rows:
        ws.append(r)
    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return buf


def _receipt(resp):
    assert resp.status_code == 201, resp.text
    return resp.json()["data"]["receipt"]


def _rows(client, headers, **params):
    resp = client.get(f"{BASE}/rows", headers=headers, params=params)
    assert resp.status_code == 200, resp.text
    return resp.json()


RESOLUTION_HEADER = ["Number", "Opened", "Description", "Assignment group", "State",
                     "Resolved", "Closed", "Priority"]
RESOLUTION_ROWS = [
    ["INC101", "01/06/2026 09:00:00", "My authenticator is locked",
     "Example IT", "Resolved", "01/06/2026 12:00:00", "02/06/2026 09:00:00", "3 - Moderate"],
    ["INC102", "02/06/2026 09:00:00", "Please replace my authenticator", "Example IT",
     "Closed", "04/06/2026 09:00:00", "", "2 - High"],
    ["INC103", "03/06/2026 23:30:00", "Printer jammed on level 3", "Example Network",
     "Open", "", "", "3 - Moderate"],
]


@pytest.fixture(autouse=True)
def group_rule(monkeypatch):
    """The starter pack has no GROUP_RULES of its own: "Example IT" is the team IT."""
    monkeypatch.setattr(starter, "GROUP_RULES", ((r"^Example (\w+)", r"\1"),))


class TestUpload:
    def test_upload_receipt_counts_new_and_updated(self, client, engineer_headers):
        first = _receipt(upload(client, engineer_headers))
        assert (first["new"], first["updated"], first["rows"]) == (3, 0, 3)

        changed = [*ROWS[0][:7], "Tableau licence expired", *ROWS[0][8:]]
        new = ["INC004", "04/06/2026 08:00:00", "Eve", "HR", "IT Systems", "", "",
               "Printer jammed", "Open", "IT", ""]
        resp = upload(client, engineer_headers, "inc2.xlsx", _make_xlsx([changed, ROWS[1], new]))
        data = resp.json()["data"]
        receipt = _receipt(resp)
        assert set(data) == {"id", "filename", "dataset", "row_count", "created_at", "receipt"}
        assert data["dataset"] == "incident" and data["row_count"] == 3
        assert receipt["new"] == 1 and receipt["updated"] == 2
        assert receipt["dataset"] == "incident"
        assert receipt["first_opened"] == "2026-06-01" and receipt["last_opened"] == "2026-06-04"
        assert receipt["has_resolution"] is False and receipt["has_priority"] is False
        assert receipt["has_notes"] is False

    def test_upload_reads_resolved_closed_priority_and_team(self, client, engineer_headers):
        receipt = _receipt(upload(client, engineer_headers, "res.xlsx",
                                  _sheet(RESOLUTION_HEADER, RESOLUTION_ROWS)))
        assert receipt["has_resolution"] is True and receipt["has_priority"] is True
        assert receipt["ignored_columns"] == []

        by_no = {r["number"]: r for r in _rows(client, engineer_headers)["data"]}
        inc = by_no["INC101"]
        assert inc["resolved_at"] == "2026-06-01T12:00:00"
        assert inc["closed_at"] == "2026-06-02T09:00:00"
        assert inc["priority"] == "3 - Moderate"
        assert inc["team"] == "IT"
        assert inc["resolution_hours"] == 3.0
        assert by_no["INC102"]["closed_at"] is None
        assert by_no["INC103"]["team"] == "Network"

        # header match is case-insensitive and accepts the "... at" / snake_case spellings
        header = ["NUMBER", "opened", "Description", "Resolved at", "closed_at", "PRIORITY"]
        row = ["INC201", datetime(2026, 6, 5, 8, 0), "Printer jammed",
               datetime(2026, 6, 5, 10, 30), "06/06/2026 08:00", "1 - Critical"]
        receipt = _receipt(upload(client, engineer_headers, "alt.xlsx", _sheet(header, [row])))
        assert receipt["has_resolution"] is True and receipt["has_priority"] is True
        alt = _rows(client, engineer_headers, q="INC201")["data"][0]
        assert alt["resolved_at"] == "2026-06-05T10:30:00"
        assert alt["closed_at"] == "2026-06-06T08:00:00"
        assert alt["priority"] == "1 - Critical"

    def test_upload_keeps_earlier_values_for_missing_or_empty_columns(
        self, client, engineer_headers, db_session
    ):
        # a full export, then one without Incident Type and with an empty Department column:
        # the ticket keeps its type (still a question) and department; present columns update
        full = [["INC201", "01/06/2026 09:00:00", "Ann", "Finance", "Inquiry/Help", "", "",
                 "new security key", "Open", "IT", "Bob"]]
        _receipt(upload(client, engineer_headers, content=_make_xlsx(full)))
        light = _sheet(["Number", "Opened", "Description", "Department", "State"],
                       [["INC201", "01/06/2026 09:00:00", "new security key", "", "Closed"],
                        ["INC202", "02/06/2026 09:00:00", "new security key", "", "Open"]])
        _receipt(upload(client, engineer_headers, "light.xlsx", light))
        live = {r.number: r for r in db_session.scalars(select(TicketRow).order_by(TicketRow.id))}
        kept = live["INC201"]
        assert (kept.incident_type, kept.department, kept.assigned_to, kept.state, kept.kind) == (
            "Inquiry/Help", "Finance", person_id("Bob"), "Closed", "Enquiry")
        assert (live["INC202"].incident_type, live["INC202"].kind) == ("", "Issue")

    def test_upload_reports_ignored_columns_and_unparsed_dates(self, client, engineer_headers):
        header = ["Number", "Opened", "Description", "Watch list", "Resolved", "SLA due", None]
        rows = [
            ["INC301", "not a date", "Printer jammed", "x", "", "y", None],
            ["INC302", "02/06/2026 09:00:00", "hello there", "", "junk", "", None],
            ["INC303", "", "My security key is locked", "", None, "", None],
        ]
        receipt = _receipt(upload(client, engineer_headers, "odd.xlsx", _sheet(header, rows)))
        assert receipt["ignored_columns"] == ["Watch list", "SLA due"]
        assert receipt["unparsed_dates"] == 2  # bad Opened + bad Resolved; blanks are not errors
        assert receipt["unclassified"] == 1  # "hello there" lands on a General * fallback
        assert receipt["first_opened"] == receipt["last_opened"] == "2026-06-02"


    def test_upload_rejects_unreadable_and_incomplete_files(self, client, engineer_headers):
        def error(name, content):
            resp = upload(client, engineer_headers, name, content)
            assert resp.status_code == 400, resp.text
            return resp.json()["detail"]

        assert "xlsx" in error("junk.xlsx", io.BytesIO(b"not a workbook"))
        assert "This spreadsheet is empty" in error("empty.xlsx", _sheet([None, None], []))
        assert "This file needs the column Number" in error("cols.xlsx", _sheet(["Number", "Opened"], []))

    def test_upload_skips_blank_lines(self, client, engineer_headers):
        rows = [RESOLUTION_ROWS[0], [None] * len(RESOLUTION_HEADER), RESOLUTION_ROWS[1]]
        receipt = _receipt(upload(client, engineer_headers, "gaps.xlsx",
                                  _sheet(RESOLUTION_HEADER, rows)))
        assert receipt["rows"] == 2


class TestSources:
    def test_staleness_moves_with_the_day_without_rescanning_the_tickets(self, client, engineer_headers, monkeypatch, freeze):
        import app.routes.tickets as tickets

        upload(client, engineer_headers)
        scans = []
        scan = tickets._sources_scan
        monkeypatch.setattr(tickets, "_sources_scan", lambda db: scans.append(1) or scan(db))
        freeze(datetime(2026, 11, 13, 12, tzinfo=timezone.utc))
        before = client.get(f"{BASE}/sources", headers=engineer_headers).json()["data"]
        freeze(datetime(2026, 11, 14, 12, tzinfo=timezone.utc))  # the next morning
        after = client.get(f"{BASE}/sources", headers=engineer_headers).json()["data"]
        assert scans == [1]  # the morning's first visit reads the cached scan
        inc = lambda data: next(d for d in data["datasets"] if d["dataset"] == "incident")  # noqa: E731
        assert inc(after)["stale_days"] == inc(before)["stale_days"] + 1
        assert inc(after)["missing_since"] == inc(before)["missing_since"]
        assert "through" not in inc(after)

    def test_sources_lists_batches_with_coverage_and_live_rows(self, client, engineer_headers):
        upload(client, engineer_headers)
        july = ["INC777", "20/07/2026 08:00:00", "Eve", "HR", "IT Systems", "Software",
                "Std", "Outlook crashes on launch", "Open", "IT", "Bob"]
        upload(client, engineer_headers, "inc2.xlsx", _make_xlsx([ROWS[0], july]))

        resp = client.get(f"{BASE}/sources", headers=engineer_headers)
        assert resp.status_code == 200, resp.text
        data = resp.json()["data"]
        ds = {d["dataset"]: d for d in data["datasets"]}
        inc = ds["incident"]
        assert (inc["first"], inc["last"], inc["rows"]) == ("2026-06-01", "2026-07-20", 4)
        assert inc["gaps"] == [{"dataset": "incident", "from": "2026-06-04", "to": "2026-07-19",
                                "acknowledged": False, "reason": "", "ack_id": None}]
        assert inc["missing_since"] == "2026-07-21"
        assert inc["stale_days"] > 60 and inc["last_upload_at"]
        assert ds["interaction"] == {
            "dataset": "interaction", "first": None, "last": None, "rows": 0, "gaps": [],
            "missing_since": None, "stale_days": None, "last_upload_at": None,
        }

        newest, oldest = data["batches"]
        assert newest["filename"] == "inc2.xlsx" and oldest["filename"] == "inc.xlsx"
        assert (oldest["row_count"], oldest["live_rows"]) == (3, 2)  # INC001 superseded
        assert (newest["row_count"], newest["live_rows"]) == (2, 2)
        assert (newest["first_opened"], newest["last_opened"]) == ("2026-06-01", "2026-07-20")
        assert newest["uploaded_by"]["full_name"] == "Eng"
        assert newest["dataset"] == "incident" and newest["created_at"]

    def test_gap_ack_is_manager_only_and_marks_gap_acknowledged(
        self, client, engineer_headers, manager_headers
    ):
        upload(client, engineer_headers)
        july = ["INC777", "20/07/2026 08:00:00", "Eve", "HR", "IT Systems", "", "",
                "Outlook crashes", "Open", "IT", ""]
        upload(client, engineer_headers, "inc2.xlsx", _make_xlsx([july]))
        body = {"dataset": "incident", "date_from": "2026-06-04", "date_to": "2026-07-19",
                "reason": "Before the ServiceNow rollout"}

        assert client.post(f"{BASE}/coverage/acks", headers=engineer_headers,
                           json=body).status_code == 403
        bad = {**body, "date_from": "2026-07-20"}
        assert client.post(f"{BASE}/coverage/acks", headers=manager_headers,
                           json=bad).status_code == 422
        resp = client.post(f"{BASE}/coverage/acks", headers=manager_headers, json=body)
        assert resp.status_code == 201, resp.text
        ack = resp.json()["data"]
        assert ack == {"id": ack["id"], **body}

        def gap():
            data = client.get(f"{BASE}/sources", headers=engineer_headers).json()["data"]
            return next(d for d in data["datasets"] if d["dataset"] == "incident")["gaps"][0]

        assert gap()["acknowledged"] is True
        assert gap()["reason"] == "Before the ServiceNow rollout"
        assert gap()["ack_id"] == ack["id"]

        url = f"{BASE}/coverage/acks/{ack['id']}"
        assert client.delete(url, headers=engineer_headers).status_code == 403
        assert client.delete(url, headers=manager_headers).status_code == 200
        assert client.delete(url, headers=manager_headers).status_code == 404
        assert gap()["acknowledged"] is False and gap()["ack_id"] is None


class TestSharedGapRule:
    """ticket_store owns the one gap rule /sources and /insight both report."""

    def test_find_gaps_flags_steps_longer_than_gap_days(self):
        from app.ticket_store import GAP_DAYS, find_gaps

        assert GAP_DAYS == 7
        # a step of exactly GAP_DAYS (6 empty days between) is a quiet week, not a gap
        days = [date(2026, 6, 1), date(2026, 6, 8), date(2026, 6, 15), date(2026, 6, 16)]
        assert find_gaps(days) == []
        # one more day (7 empty days, 2–8 Jun) is a missing export
        days = [date(2026, 6, 1), date(2026, 6, 9), date(2026, 6, 10)]
        assert find_gaps(days) == [(date(2026, 6, 2), date(2026, 6, 8))]
        assert find_gaps([]) == [] and find_gaps([date(2026, 6, 1)]) == []

    def test_gap_out_marks_ack_only_when_it_covers_the_whole_gap(self):
        from app.models import TicketGapAck
        from app.ticket_store import covering_ack, gap_out

        lo, hi = date(2026, 6, 4), date(2026, 7, 19)
        wide = TicketGapAck(id=5, dataset="incident", date_from=date(2026, 6, 1),
                            date_to=date(2026, 7, 31), reason="Pre-rollout")
        short = TicketGapAck(id=6, dataset="incident", date_from=date(2026, 6, 10),
                             date_to=date(2026, 7, 31), reason="Partial")
        other = TicketGapAck(id=7, dataset="interaction", date_from=date(2026, 1, 1),
                             date_to=date(2026, 12, 31), reason="Other dataset")

        assert covering_ack([short, other], "incident", lo, hi) is None
        ack = covering_ack([short, other, wide], "incident", lo, hi)
        assert ack is wide
        assert gap_out("incident", lo, hi, ack) == {
            "dataset": "incident", "from": "2026-06-04", "to": "2026-07-19",
            "acknowledged": True, "reason": "Pre-rollout", "ack_id": 5,
        }
        assert gap_out("incident", lo, hi, None) == {
            "dataset": "incident", "from": "2026-06-04", "to": "2026-07-19",
            "acknowledged": False, "reason": "", "ack_id": None,
        }


class TestSharedExplainSerializer:
    """ticket_store owns the Explain shape /rows/{id}/explain and /rules/test both return."""

    def test_rule_ref_is_the_contract_rule_ref(self):
        from app.ticket_store import rule_ref
        from app.tickets import Rule

        assert rule_ref(None) is None
        assert rule_ref(Rule("topic", r"\bprinter\b", "Printer Issue", 40, id=9)) == {
            "id": 9, "kind": "topic", "pattern": r"\bprinter\b",
            "label": "Printer Issue", "priority": 40,
        }
        shipped = rule_ref(Rule("app", "zoom", "Zoom", 50))
        assert shipped["id"] is None and shipped["kind"] == "app"

    def test_explain_payload_maps_every_signal(self):
        from app.ticket_store import explain_payload
        from app.tickets import Explanation, Rule

        topic_rule = Rule("topic", "print", "Printer Issue", 30, id=3)
        e = Explanation(kind="Issue", kind_source="issue-words", topic="Printer Issue",
                        topic_source="rule", topic_rule=topic_rule, application="",
                        app_source="none", app_rule=None)
        assert explain_payload(e) == {
            "kind": {"value": "Issue", "source": "issue-words"},
            "topic": {"value": "Printer Issue", "source": "rule", "rule": {
                "id": 3, "kind": "topic", "pattern": "print",
                "label": "Printer Issue", "priority": 30,
            }},
            "application": {"value": "", "source": "none", "rule": None},
        }


class TestExplore:
    def test_rows_filters_sort_and_fields(self, client, engineer_headers):
        upload(client, engineer_headers, "res.xlsx", _sheet(RESOLUTION_HEADER, RESOLUTION_ROWS))

        body = _rows(client, engineer_headers, sort="-resolution")
        assert [r["number"] for r in body["data"]] == ["INC102", "INC101", "INC103"]
        assert body["meta"] == {"total": 3, "page": 1, "limit": 50}
        late = body["data"][2]
        assert late["dataset"] == "incident"
        assert late["opened"] == "2026-06-03T23:30:00"  # naive local, no zone suffix
        assert late["family"] == "Hardware & Devices"

        def numbers(**params):
            return [r["number"] for r in _rows(client, engineer_headers, **params)["data"]]

        assert numbers(family="Accounts & Access", sort="opened") == ["INC101", "INC102"]
        assert numbers(team="Network") == ["INC103"]
        assert numbers(state="Closed") == ["INC102"]
        assert numbers(priority="3 - Moderate", sort="number") == ["INC101", "INC103"]
        assert numbers(scope="interaction") == []
        assert numbers(date_from="2026-06-03", date_to="2026-06-03") == ["INC103"]
        paged = _rows(client, engineer_headers, page=2, limit=2)
        assert [r["number"] for r in paged["data"]] == ["INC101"]
        assert paged["meta"] == {"total": 3, "page": 2, "limit": 2}

        for bad in ({"sort": "caller"}, {"scope": "bogus"}, {"date_from": "junk"}):
            assert client.get(f"{BASE}/rows", headers=engineer_headers,
                              params=bad).status_code == 400

    def test_rows_search_covers_topic_and_application(self, client, engineer_headers):
        sep = ["INC010", "05/06/2026 09:00:00", "Fay", "HR", "IT Systems", "", "",
               "Symantec is blocking my traffic", "Open", "IT", ""]
        upload(client, engineer_headers, "inc.xlsx", _make_xlsx([*ROWS, sep]))

        def numbers(q):
            return {r["number"] for r in _rows(client, engineer_headers, q=q)["data"]}

        assert numbers("remote access") == {"INC003"}  # topic "VPN or Remote Access" only
        assert numbers("endpoint protection") == {"INC010"}  # application only
        assert numbers("carol") == set()  # no name is kept
        assert numbers(person_id("Carol")) == {"INC002"}  # caller
        assert numbers("inc001") == {"INC001"}  # number

    def test_explain_endpoint_returns_rule_source(self, client, engineer_headers):
        upload(client, engineer_headers)
        row = _rows(client, engineer_headers, q="INC003")["data"][0]

        resp = client.get(f"{BASE}/rows/{row['id']}/explain", headers=engineer_headers)
        assert resp.status_code == 200, resp.text
        data = resp.json()["data"]
        assert data["kind"] == {"value": "Issue", "source": data["kind"]["source"]}
        assert data["topic"]["value"] == "VPN or Remote Access"
        assert data["topic"]["source"] == "rule"
        rule = data["topic"]["rule"]
        assert set(rule) == {"id", "kind", "pattern", "label", "priority"}
        assert isinstance(rule["id"], int) and rule["kind"] == "topic"
        assert rule["label"] == "VPN or Remote Access"
        assert data["application"] == {"value": "", "source": "none", "rule": None}

        assert client.get(f"{BASE}/rows/99999/explain",
                          headers=engineer_headers).status_code == 404

    def test_explain_reports_ai_source(self, client, engineer_headers, db_session):
        upload(client, engineer_headers)
        row = db_session.scalar(select(TicketRow).where(TicketRow.number == "INC002"))
        row.topic, row.application, row.label_source = "Printer Issue", "", "ai"
        db_session.commit()

        data = client.get(f"{BASE}/rows/{row.id}/explain", headers=engineer_headers).json()["data"]
        assert data["topic"] == {"value": "Printer Issue", "source": "ai", "rule": None}
        assert data["application"] == {"value": "", "source": "ai", "rule": None}
        assert data["kind"]["value"] == "Enquiry"

    def test_facets_are_untruncated(self, client, engineer_headers, db_session):
        user = db_session.scalar(select(User)) or make_user(db_session, "up@example.com")
        batch = TicketBatch(filename="x.xlsx", dataset="incident", uploaded_by_id=user.id)
        db_session.add(batch)
        db_session.flush()
        for i in range(40):
            for n in range(1 + i % 2):
                db_session.add(TicketRow(
                    batch_id=batch.id, number=f"INC{i:03d}{n}", opened=datetime(2026, 6, 1, 9),
                    topic=f"Topic {i:02d}", kind="Issue", team="IT", state="Open",
                    priority="3 - Moderate" if i else "",
                    application="Tableau" if i < 3 else "", department="HR",
                ))
        db_session.commit()

        resp = client.get(f"{BASE}/facets", headers=engineer_headers)
        assert resp.status_code == 200, resp.text
        facets = resp.json()["data"]
        assert set(facets) == {"topics", "families", "applications", "teams", "departments",
                               "states", "priorities", "kinds"}
        assert len(facets["topics"]) == 40
        assert facets["topics"][0] == {"label": "Topic 01", "count": 2}  # count desc, label
        assert facets["applications"] == [{"label": "Tableau", "count": 4}]
        assert facets["priorities"] == [{"label": "3 - Moderate", "count": 59}]  # '' dropped
        assert facets["families"] == [{"label": "Other topics", "count": 60}]
        assert facets["kinds"] == [{"label": "Issue", "count": 60}]

        later = client.get(f"{BASE}/facets", headers=engineer_headers,
                           params={"date_from": "2026-06-02"}).json()["data"]
        assert later["topics"] == []

    def test_download_honours_filters_and_names_period(self, client, engineer_headers):
        upload(client, engineer_headers)
        upload(client, engineer_headers, "walkups.xlsx", _make_interaction_xlsx())

        resp = client.get(f"{BASE}/download", headers=engineer_headers, params={
            "scope": "incident", "date_from": "2026-06-02", "date_to": "2026-06-03",
            "kind": "Issue",
        })
        assert resp.status_code == 200, resp.text
        disposition = resp.headers["content-disposition"]
        assert 'filename="tickets_incident_2026-06-02_2026-06-03.xlsx"' in disposition
        ws = openpyxl.load_workbook(io.BytesIO(resp.content)).active
        header = [c.value for c in ws[1]]
        body = [dict(zip(header, (c.value for c in r))) for r in ws.iter_rows(min_row=2)]
        assert [r["Number"] for r in body] == ["INC003"]
        assert body[0]["Opened"] == "03/06/2026 11:00:00"
        assert body[0]["Topic"] == "VPN or Remote Access" and body[0]["Team"] == "IT"

        everything = client.get(f"{BASE}/download", headers=engineer_headers)
        assert 'filename="tickets_all_start_end.xlsx"' in everything.headers["content-disposition"]
        ws = openpyxl.load_workbook(io.BytesIO(everything.content)).active
        assert ws.max_row == 6  # header + 3 incidents + 2 walk-ups

        slowest = client.get(f"{BASE}/download", headers=engineer_headers,
                             params={"sort": "-resolution", "scope": "incident"})
        ws = openpyxl.load_workbook(io.BytesIO(slowest.content)).active
        assert ws.max_row == 4  # no resolution data: every row kept, newest first
        assert [r[0].value for r in ws.iter_rows(min_row=2)] == ["INC003", "INC002", "INC001"]

        searched = client.get(f"{BASE}/download", headers=engineer_headers, params={"q": "tableau"})
        assert openpyxl.load_workbook(io.BytesIO(searched.content)).active.max_row == 2

        none = client.get(f"{BASE}/download", headers=engineer_headers, params={"topic": "Nope"})
        assert none.status_code == 404


class TestRetired:
    def test_retired_endpoints_are_gone(self, client, engineer_headers):
        batch_id = upload(client, engineer_headers).json()["data"]["id"]
        gone = [
            ("get", "/summary"), ("get", "/batches"), ("get", "/coverage"),
            ("get", f"/batches/{batch_id}/summary"), ("get", f"/batches/{batch_id}/rows"),
            ("get", f"/batches/{batch_id}/download"),
            ("post", f"/batches/{batch_id}/reclassify"), ("post", f"/batches/{batch_id}/analyse"),
            ("post", f"/batches/{batch_id}/ai-classify"),
        ]
        for method, path in gone:
            status = getattr(client, method)(f"{BASE}{path}", headers=engineer_headers).status_code
            assert status in (404, 405), (method, path, status)
