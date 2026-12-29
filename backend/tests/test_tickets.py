import io

import openpyxl

from app import starter
from app.ticket_people import person_id
from app.tickets import Rule, _compile, classify, explain
from tests.ticket_fixtures import ROWS, _make_interaction_xlsx, _make_xlsx, upload

COMPILED = _compile([Rule(*r) for r in starter.DEFAULT_RULES])


def _c(desc, itype="IT Systems", cat="", sub=""):
    return classify(desc, itype, cat, sub, COMPILED)


class TestClassifier:
    def test_the_rules_name_what_people_ask_for(self):
        cases = {
            "VPN will not connect": "VPN or Remote Access",
            "badge reader broken": "Facilities or Building",
            "The air conditioning on level 3 is leaking": "Facilities or Building",
            "The air conditioner is leaking": "Facilities or Building",
            "Threshold exceeded on the mail server": "Monitoring Alert",
            "Password expired and my account is locked": "Account or Password",
            "Code from the authenticator app is rejected": "Authenticator or MFA",
            "Smart card not accepted at sign-in": "Login or Certificate Issue",
            "Please give me permission to the finance site": "Access Rights",
            "Laptop battery does not charge": "Hardware Issue",
            "The printer on level 2 is out of toner": "Printer Issue",
            "Thumb drive not detected": "Storage Media or Hard Disk",
            "Need a licence for a drawing program": "Software or Application Issue",
            "Patches are missing on my computer": "Updates or Patching",
            "I opened a phishing link": "Antivirus or Malware",
            "Wi-Fi drops every hour": "Network Connectivity",
            "Mailbox is full": "Email Issue",
            "SharePoint page does not open": "Collaboration Platform",
            "Cannot open the shared drive": "Shared Drive Access",
            "How do I send a large file to a supplier?": "File Transfer Issue",
            "New joiner starts on Monday": "Onboarding",
            "Offboarding for a leaver": "Offboarding",
            "Quotation for ten headsets": "Procurement",
            "New work phone": "Mobile or Phone",
            "Projector in the board room": "Meeting Room or AV",
            "Write-off of old assets": "Inventory or Asset",
        }
        assert {desc: _c(desc).topic for desc in cases} == cases

    def test_every_rule_has_its_own_pattern(self):
        patterns = [(kind, pattern) for kind, pattern, _label, _prio in starter.DEFAULT_RULES]
        assert len(set(patterns)) == len(patterns)
        assert len(COMPILED["topic"]) + len(COMPILED["app"]) == len(patterns)  # none is a bad pattern

    def test_a_facilities_ticket_carries_no_application(self):
        c = _c("Badge reader broken, please raise it in ServiceNow")
        assert (c.topic, c.application) == ("Facilities or Building", "")

    def test_a_facilities_category_decides_only_when_no_rule_does(self):
        assert _c("The gizmotron hums", cat="Facilities request").topic == "Facilities or Building"
        assert _c("Cannot print", cat="Facilities request").topic == "Printer Issue"

    def test_an_added_application_rule_for_facilities_systems_is_not_software(self):
        comp = _compile([Rule(*r) for r in starter.DEFAULT_RULES]
                        + [Rule("app", r"\brooms\b", "Facilities Booking", 5)])
        for desc, topic in (("The rooms software shows an error", "Facilities or Building"),
                            ("Cannot print from the rooms screen", "Printer Issue")):
            c = classify(desc, "", "", "", comp)
            assert (c.topic, c.application) == (topic, "")

    def test_a_monitoring_category_is_an_alert_whatever_the_text_says(self):
        for category in ("Monitoring", " monitoring ALERT "):
            e = explain("Sensor for EMAIL01 failed", "", category, "", COMPILED)
            assert (e.kind, e.kind_source) == ("Issue", "monitoring-alert")
            assert (e.topic, e.topic_source, e.application) == ("Monitoring Alert", "monitoring-alert", "")

    def test_enquiry_detection(self):
        c = _c("Is it possible to see which shared drives I can open?", "Inquiry/Help")
        assert c.kind == "Enquiry"

    def test_blank_description_falls_back_to_category(self):
        c = _c("", "IT Systems", "Software", "New licence")
        assert c.topic == "Software / New licence (from category)"

    def test_install_fallback_rejects_junk(self):
        c = _c("Cannot install the software, it stops halfway")
        assert c.topic == "Software or Application Issue"
        assert c.application == "Unspecified"

    def test_install_fallback_extracts_real_name(self):
        c = _c("Error installing Blender on my work laptop")
        assert c.application == "Blender"

    def test_unmatched_desc_with_app_name_is_software(self):
        c = _c("Docker requesting virtualization to be enabled")
        assert c.topic == "Software or Application Issue"
        assert c.application == "Docker"

    def test_unmatched_desc_falls_back_to_category(self):
        c = _c("The gizmotron shows stale info", cat="Hardware", sub="Laptop")
        assert c.topic == "Hardware / Laptop (from category)"

    def test_unmatched_desc_is_never_other(self):
        assert _c("The gizmotron shows stale info").topic == "General Issue"
        assert _c("May I know the gizmotron colour?").topic == "General Enquiry"

    def test_explain_reports_rule_source(self):
        e = explain("Cannot print to the level 5 printer", "IT Systems", "", "", COMPILED)
        assert e.topic == "Printer Issue"
        assert e.topic_source == "rule"
        assert e.topic_rule is not None and e.topic_rule.label == "Printer Issue"
        assert e.kind == "Issue" and e.kind_source == "issue-words"

    def test_explain_reports_category_fallback(self):
        e = explain("", "IT Systems", "Hardware", "Laptop", COMPILED)
        assert e.topic_source == "no-description"
        assert e.kind_source == "default"
        e = explain("The gizmotron hums", "IT Systems", "Hardware", "Laptop", COMPILED)
        assert e.topic_source == "category-fallback"
        assert e.topic_rule is None

    def test_explain_reports_kind_and_fallback_sources(self):
        e = explain("The gizmotron hums", "IT Systems", "", "", COMPILED)
        assert (e.topic, e.topic_source, e.kind_source) == ("General Issue", "kind-fallback", "default")
        e = explain("May I know the gizmotron colour?", "IT Systems", "", "", COMPILED)
        assert e.kind_source == "enquiry-words"
        e = explain("Gizmotron for the lab", "Inquiry/Help", "", "", COMPILED)
        assert e.kind_source == "incident-type"
        e = explain("Please set up the gizmotron", "IT Systems", "", "", COMPILED)
        assert e.kind_source == "request-words"
        e = explain("", "IT Systems", "", "", COMPILED)
        assert (e.topic, e.topic_source) == ("Unclassified (no description)", "no-description")
        e = explain("Gizmotron", "IT Systems", "Facilities request", "", COMPILED)
        assert e.topic_source == "facilities-category"

    def test_explain_reports_application_sources(self):
        e = explain("Docker requesting virtualization to be enabled", "IT Systems", "", "", COMPILED)
        assert (e.topic_source, e.app_source) == ("app-implies-software", "rule")
        assert e.topic_rule is None and e.app_rule.label == "Docker"
        e = explain("Error installing Blender on my work laptop", "IT Systems", "", "", COMPILED)
        assert (e.application, e.app_source, e.app_rule) == ("Blender", "install-phrase", None)
        e = explain("Cannot install the software, it stops halfway", "", "", "", COMPILED)
        assert (e.application, e.app_source) == ("Unspecified", "unspecified")
        e = explain("Cannot print to the level 5 printer", "IT Systems", "", "", COMPILED)
        assert (e.application, e.app_source, e.app_rule) == ("", "none", None)

    def test_classify_matches_explain(self):
        for desc in ("Unable to install Tableau, error 1603", "How do I apply for a new security key?",
                     "Cannot connect to the VPN from home", "hello there", ""):
            c, e = _c(desc), explain(desc, "IT Systems", "", "", COMPILED)
            assert (c.kind, c.topic, c.application) == (e.kind, e.topic, e.application)

    def test_application_tagged_outside_software_topic(self):
        c = _c("Cannot print the Tableau report")
        assert c.topic == "Printer Issue"
        assert c.application == "Tableau"

    def test_compile_keeps_rule_objects_and_skips_bad_patterns(self):
        rule = Rule("topic", r"gizmo", "Gizmo", 1, id=7)
        compiled = _compile([rule, Rule("topic", "([", "Broken", 0)])
        assert [r for _p, r in compiled["topic"]] == [rule]
        assert explain("gizmo down", "", "", "", compiled).topic_rule.id == 7


def _get(client, headers, path, **params):
    resp = client.get(f"/api/tickets{path}", headers=headers, params=params)
    assert resp.status_code == 200, resp.text
    return resp.json()


def _total(client, headers, **params):
    return _get(client, headers, "/rows", **params)["meta"]["total"]


class TestRoutes:
    def _upload(self, client, headers):
        return upload(client, headers)

    def test_upload_classify_facets_rows_download(self, client, engineer_headers):
        resp = self._upload(client, engineer_headers)
        assert resp.status_code == 201, resp.text
        batch = resp.json()["data"]
        assert batch["row_count"] == 3

        facets = _get(client, engineer_headers, "/facets")["data"]
        kinds = {f["label"]: f["count"] for f in facets["kinds"]}
        assert sum(kinds.values()) == 3
        assert kinds["Issue"] == 2
        assert kinds["Enquiry"] == 1
        topics = {t["label"] for t in facets["topics"]}
        assert "VPN or Remote Access" in topics
        assert facets["applications"][0]["label"] == "Tableau"

        rows = _get(client, engineer_headers, "/rows", topic="VPN or Remote Access")["data"]
        assert len(rows) == 1 and rows[0]["number"] == "INC003"

        d = client.get("/api/tickets/download", headers=engineer_headers)
        assert d.status_code == 200
        wb = openpyxl.load_workbook(io.BytesIO(d.content))
        header = [c.value for c in wb.active[1]]
        assert header[-3:] == ["Enquiries or Issues", "Topic", "Application"]

    def test_date_range_filters_rows_and_facets(self, client, engineer_headers):
        self._upload(client, engineer_headers)
        rows = _get(client, engineer_headers, "/rows",
                    date_from="2026-06-02", date_to="2026-06-02")["data"]
        assert len(rows) == 1 and rows[0]["number"] == "INC002"

        kinds = _get(client, engineer_headers, "/facets", date_from="2026-06-03")["data"]["kinds"]
        assert sum(k["count"] for k in kinds) == 1

        bad = client.get("/api/tickets/rows", headers=engineer_headers,
                         params={"date_from": "junk"})
        assert bad.status_code == 400

    def test_upload_rejects_non_xlsx(self, client, engineer_headers):
        resp = client.post(
            "/api/tickets/upload",
            headers=engineer_headers,
            files={"file": ("inc.csv", io.BytesIO(b"a,b"), "text/csv")},
        )
        assert resp.status_code == 400

    def test_facets_include_teams(self, client, engineer_headers):
        self._upload(client, engineer_headers)
        teams = _get(client, engineer_headers, "/facets")["data"]["teams"]
        assert teams == [{"label": "IT", "count": 3}]

    def test_delete_batch(self, client, manager_headers):
        batch_id = self._upload(client, manager_headers).json()["data"]["id"]
        url = f"/api/tickets/batches/{batch_id}"
        assert client.delete(url, headers=manager_headers).status_code == 200
        assert _total(client, manager_headers) == 0
        assert _get(client, manager_headers, "/sources")["data"]["batches"] == []
        assert client.delete(url, headers=manager_headers).status_code == 404

    def test_delete_batch_is_manager_only(self, client, engineer_headers):
        batch_id = self._upload(client, engineer_headers).json()["data"]["id"]
        resp = client.delete(f"/api/tickets/batches/{batch_id}", headers=engineer_headers)
        assert resp.status_code == 403


class TestAggregate:
    def _upload(self, client, headers, name, content):
        return upload(client, headers, name, content).json()["data"]

    def test_upload_detects_dataset(self, client, engineer_headers):
        ia = self._upload(client, engineer_headers, "walkups.xlsx", _make_interaction_xlsx())
        inc = self._upload(client, engineer_headers, "inc.xlsx", _make_xlsx(ROWS))
        assert ia["dataset"] == "interaction"
        assert inc["dataset"] == "incident"
        listed = _get(client, engineer_headers, "/sources")["data"]["batches"]
        assert {b["dataset"] for b in listed} == {"interaction", "incident"}

    def test_rows_amalgamate_and_dedupe(self, client, engineer_headers):
        self._upload(client, engineer_headers, "inc.xlsx", _make_xlsx(ROWS))
        self._upload(client, engineer_headers, "inc2.xlsx", _make_xlsx(ROWS))  # re-upload overlap
        self._upload(client, engineer_headers, "walkups.xlsx", _make_interaction_xlsx())

        both = _get(client, engineer_headers, "/rows")
        assert both["meta"]["total"] == 5  # 3 incidents (deduped) + 2 walk-ups
        months = {r["opened"][:7] for r in both["data"]}
        assert months == {"2026-06", "2026-09"}

        assert _total(client, engineer_headers, scope="incident") == 3
        teams = _get(client, engineer_headers, "/facets", scope="incident")["data"]["teams"]
        assert teams == [{"label": "IT", "count": 3}]
        assert _total(client, engineer_headers, scope="interaction") == 2

        assert client.get("/api/tickets/rows?scope=bogus",
                          headers=engineer_headers).status_code == 400

    def test_drill_filters_match_facet_counts(self, client, engineer_headers):
        self._upload(client, engineer_headers, "inc.xlsx", _make_xlsx(ROWS))
        top = _get(client, engineer_headers, "/facets")["data"]["topics"][0]

        drill = _get(client, engineer_headers, "/rows", topic=top["label"])
        assert drill["meta"]["total"] == top["count"]
        assert {r["topic"] for r in drill["data"]} == {top["label"]}

        team = _get(client, engineer_headers, "/rows", team="IT")
        assert {r["team"] for r in team["data"]} == {"IT"}
        assert team["meta"]["total"] > 0

        assert _total(client, engineer_headers, topic="No Such Topic") == 0

    def test_rows_and_download_aggregate(self, client, engineer_headers):
        self._upload(client, engineer_headers, "inc.xlsx", _make_xlsx(ROWS))
        self._upload(client, engineer_headers, "walkups.xlsx", _make_interaction_xlsx())

        r = _get(client, engineer_headers, "/rows", scope="interaction")
        assert r["meta"]["total"] == 2
        assert {row["number"] for row in r["data"]} == {"IMS001", "IMS002"}
        assert {row["dataset"] for row in r["data"]} == {"interaction"}

        assert _total(client, engineer_headers, q="Tableau") == 1

        d = client.get("/api/tickets/download?scope=incident", headers=engineer_headers)
        assert d.status_code == 200
        wb = openpyxl.load_workbook(io.BytesIO(d.content))
        assert wb.active.max_row == 4  # header + 3 incidents


class TestCoverage:
    def _upload(self, client, headers, name, content):
        return upload(client, headers, name, content).json()["data"]

    def _coverage(self, client, headers):
        datasets = _get(client, headers, "/sources")["data"]["datasets"]
        return {c["dataset"]: c for c in datasets}

    def test_coverage_tail_and_interior_gap(self, client, engineer_headers):
        self._upload(client, engineer_headers, "inc.xlsx", _make_xlsx(ROWS))
        july = [["INC777", "20/07/2026 08:00:00", "Eve", "HR", "IT Systems", "Software",
                 "Std", "Outlook crashes on launch", "Open", "IT", "Bob"]]
        self._upload(client, engineer_headers, "inc2.xlsx", _make_xlsx(july))
        self._upload(client, engineer_headers, "walkups.xlsx", _make_interaction_xlsx())

        cov = self._coverage(client, engineer_headers)
        inc = cov["incident"]
        assert inc["first"] == "2026-06-01" and inc["last"] == "2026-07-20"
        assert [(g["from"], g["to"]) for g in inc["gaps"]] == [("2026-06-04", "2026-07-19")]
        assert inc["missing_since"] == "2026-07-21"

        ia = cov["interaction"]
        assert ia["first"] == "2026-09-22" and ia["last"] == "2026-09-22"
        assert ia["gaps"] == []
        # holds for any run date after 2026-09-24 (fixture data ends 22 Sep 2026)
        assert ia["missing_since"] == "2026-09-23"

    def test_coverage_empty_dataset(self, client, engineer_headers):
        self._upload(client, engineer_headers, "inc.xlsx", _make_xlsx(ROWS))
        cov = self._coverage(client, engineer_headers)
        assert cov["interaction"] == {
            "dataset": "interaction", "first": None, "last": None, "rows": 0,
            "gaps": [], "missing_since": None, "stale_days": None, "last_upload_at": None,
        }
        assert cov["incident"]["first"] == "2026-06-01"


def _bogus_dimension(buf):
    """ServiceNow exports declare <dimension ref='A1:A1'/>; reproduce that."""
    import re as _re
    import zipfile

    src = zipfile.ZipFile(buf)
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as dst:
        for item in src.infolist():
            data = src.read(item.filename)
            if item.filename.startswith("xl/worksheets/sheet"):
                data = _re.sub(rb"<dimension ref=\"[^\"]*\"/>", b'<dimension ref="A1:A1"/>', data)
            dst.writestr(item, data)
    out.seek(0)
    return out


class TestServiceNowExports:
    def test_upload_survives_bogus_dimension(self, client, engineer_headers):
        resp = client.post(
            "/api/tickets/upload",
            headers=engineer_headers,
            files={"file": ("inc.xlsx", _bogus_dimension(_make_xlsx(ROWS)),
                            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
        )
        assert resp.status_code == 201, resp.text
        assert resp.json()["data"]["row_count"] == 3

    def test_upload_interaction_export_maps_columns(self, client, engineer_headers):
        resp = client.post(
            "/api/tickets/upload",
            headers=engineer_headers,
            files={"file": ("ia.xlsx", _make_interaction_xlsx(),
                            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
        )
        assert resp.status_code == 201, resp.text
        batch = resp.json()["data"]
        assert batch["row_count"] == 2
        assert batch["dataset"] == "interaction"
        rows = _get(client, engineer_headers, "/rows", scope="interaction")["data"]
        by_no = {r["number"]: r for r in rows}
        assert by_no["IMS001"]["description"] == "Account blocked, password expired"
        assert by_no["IMS001"]["caller"] == person_id("Alice Tan")  # a number, never the name
        assert by_no["IMS001"]["location"] == "Main office Level 5"
        assert by_no["IMS001"]["topic"] == "Account or Password"
        assert by_no["IMS002"]["state"] == "Closed Abandoned"

    def test_upload_reads_all_sheets(self, client, engineer_headers):
        wb = openpyxl.Workbook()
        header = ["Number", "Opened", "Caller", "Department String", "Incident Type",
                  "Category", "Subcategory", "Description", "State", "Assignment group",
                  "Assigned to"]
        ws1 = wb.active
        ws1.title = "Page 1"
        ws1.append(header)
        ws1.append(ROWS[0])
        ws1.append(ROWS[1])
        ws2 = wb.create_sheet("Page 2")
        ws2.append(header)
        ws2.append(ROWS[2])
        buf = io.BytesIO()
        wb.save(buf)
        buf.seek(0)
        resp = client.post(
            "/api/tickets/upload",
            headers=engineer_headers,
            files={"file": ("inc.xlsx", buf,
                            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
        )
        assert resp.status_code == 201, resp.text
        assert resp.json()["data"]["row_count"] == 3
