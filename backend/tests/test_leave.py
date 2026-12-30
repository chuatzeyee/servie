from datetime import date, timedelta

import pytest

from app import clock
from app.routes.leave import weekdays_between


class TestWeekdays:
    def test_single_weekday(self):
        assert weekdays_between(date(2026, 7, 20), date(2026, 7, 20)) == 1  # Mon

    def test_single_weekend_day(self):
        assert weekdays_between(date(2026, 7, 18), date(2026, 7, 18)) == 0  # Sat

    def test_full_week(self):
        assert weekdays_between(date(2026, 7, 20), date(2026, 7, 26)) == 5

    def test_spanning_weekend(self):
        # Fri 17 Jul to Mon 20 Jul = Fri + Mon
        assert weekdays_between(date(2026, 7, 17), date(2026, 7, 20)) == 2

    def test_two_weeks(self):
        assert weekdays_between(date(2026, 7, 6), date(2026, 7, 19)) == 10


def _report(client, headers, **kw):
    body = {
        "leave_type": "annual",
        "start_date": "2026-08-03",
        "end_date": "2026-08-05",
        **kw,
    }
    return client.post("/api/leave", headers=headers, json=body)


class TestLeaveRoutes:
    def test_report_and_days_count(self, client, engineer_headers):
        resp = _report(client, engineer_headers)  # Mon-Wed
        assert resp.status_code == 201, resp.text
        data = resp.json()["data"]
        assert data["days"] == 3.0
        assert data["leave_type"] == "annual"
        assert data["user"]["email"] == "eng@example.com"

    def test_weekend_span_counts_weekdays_only(self, client, engineer_headers):
        resp = _report(client, engineer_headers, start_date="2026-08-07", end_date="2026-08-10")
        assert resp.json()["data"]["days"] == 2.0  # Fri + Mon

    def test_half_day(self, client, engineer_headers):
        resp = _report(
            client, engineer_headers,
            start_date="2026-08-03", end_date="2026-08-03", day_part="am",
        )
        assert resp.json()["data"]["days"] == 0.5

    def test_half_day_multi_day_rejected(self, client, engineer_headers):
        resp = _report(client, engineer_headers, day_part="pm")
        assert resp.status_code == 422

    def test_end_before_start_rejected(self, client, engineer_headers):
        resp = _report(client, engineer_headers, start_date="2026-08-05", end_date="2026-08-03")
        assert resp.status_code == 422

    def test_overlap_rejected(self, client, engineer_headers):
        assert _report(client, engineer_headers).status_code == 201
        resp = _report(client, engineer_headers, start_date="2026-08-05", end_date="2026-08-07")
        assert resp.status_code == 409
        assert "This overlaps your" in str(resp.json())

    def test_overlap_other_user_ok(self, client, engineer_headers, manager_headers):
        assert _report(client, engineer_headers).status_code == 201
        assert _report(client, manager_headers).status_code == 201

    def test_range_cap(self, client, engineer_headers):
        resp = _report(client, engineer_headers, start_date="2026-01-01", end_date="2026-06-01")
        assert resp.status_code == 400

    def test_update_own(self, client, engineer_headers):
        eid = _report(client, engineer_headers).json()["data"]["id"]
        resp = client.put(
            f"/api/leave/{eid}",
            headers=engineer_headers,
            json={"leave_type": "medical", "start_date": "2026-08-03", "end_date": "2026-08-04"},
        )
        assert resp.status_code == 200
        assert resp.json()["data"]["leave_type"] == "medical"

    def test_cannot_touch_others(self, client, engineer_headers, manager_headers):
        eid = _report(client, engineer_headers).json()["data"]["id"]
        resp = client.put(
            f"/api/leave/{eid}",
            headers=manager_headers,
            json={"leave_type": "annual", "start_date": "2026-08-03", "end_date": "2026-08-04"},
        )
        assert resp.status_code == 403
        assert client.delete(f"/api/leave/{eid}", headers=manager_headers).status_code == 403

    def test_admin_can_delete_any(self, client, engineer_headers, admin_headers):
        eid = _report(client, engineer_headers).json()["data"]["id"]
        assert client.delete(f"/api/leave/{eid}", headers=admin_headers).status_code == 200

    def test_summary_totals(self, client, engineer_headers):
        _report(client, engineer_headers)  # 3 days annual
        _report(
            client, engineer_headers,
            leave_type="medical", start_date="2026-08-10", end_date="2026-08-10",
        )
        resp = client.get("/api/leave/summary", headers=engineer_headers, params={"year": 2026})
        totals = resp.json()["data"]["totals"]
        assert totals["annual"] == 3.0
        assert totals["medical"] == 1.0
        assert totals["planned"] == 0.0

    def test_board_shape(self, client, engineer_headers):
        today = clock.today()
        _report(
            client, engineer_headers,
            start_date=today.isoformat(), end_date=today.isoformat(),
        )
        resp = client.get("/api/leave/board", headers=engineer_headers)
        data = resp.json()["data"]
        assert data["today"] == today.isoformat()
        assert len(data["out_today"]) == 1
        assert len(data["out_this_week"]) == 1

    def test_board_bad_month(self, client, engineer_headers):
        resp = client.get("/api/leave/board", headers=engineer_headers, params={"month": "julie"})
        assert resp.status_code == 400

    def test_board_specific_month(self, client, engineer_headers):
        _report(client, engineer_headers)  # Aug 2026
        resp = client.get("/api/leave/board", headers=engineer_headers, params={"month": "2026-08"})
        data = resp.json()["data"]
        assert data["month"] == "2026-08"
        assert len(data["entries"]) == 1

    def test_summary_rejects_out_of_range_year(self, client, engineer_headers):
        for bad in (10000, -1, 0):
            resp = client.get(
                "/api/leave/summary", headers=engineer_headers, params={"year": bad}
            )
            assert resp.status_code == 422, f"year={bad} -> {resp.status_code}"

    def test_am_and_pm_same_day_allowed(self, client, engineer_headers):
        am = _report(
            client, engineer_headers,
            start_date="2026-08-03", end_date="2026-08-03", day_part="am",
        )
        assert am.status_code == 201
        pm = _report(
            client, engineer_headers,
            leave_type="medical", start_date="2026-08-03", end_date="2026-08-03", day_part="pm",
        )
        assert pm.status_code == 201
        dup = _report(
            client, engineer_headers,
            start_date="2026-08-03", end_date="2026-08-03", day_part="am",
        )
        assert dup.status_code == 409
        full = _report(client, engineer_headers, start_date="2026-08-03", end_date="2026-08-03")
        assert full.status_code == 409

    def test_update_within_own_old_range(self, client, engineer_headers):
        eid = _report(client, engineer_headers).json()["data"]["id"]  # Aug 3-5
        resp = client.put(
            f"/api/leave/{eid}",
            headers=engineer_headers,
            json={"leave_type": "annual", "start_date": "2026-08-04", "end_date": "2026-08-04"},
        )
        assert resp.status_code == 200, resp.text

    def test_admin_cannot_update_others(self, client, engineer_headers, admin_headers):
        eid = _report(client, engineer_headers).json()["data"]["id"]
        resp = client.put(
            f"/api/leave/{eid}",
            headers=admin_headers,
            json={"leave_type": "planned", "start_date": "2026-08-03", "end_date": "2026-08-05"},
        )
        assert resp.status_code == 403

    def test_board_visible_to_other_users(self, client, engineer_headers, manager_headers):
        _report(client, engineer_headers)
        resp = client.get(
            "/api/leave/board", headers=manager_headers, params={"month": "2026-08"}
        )
        entries = resp.json()["data"]["entries"]
        assert any(e["user"]["email"] == "eng@example.com" for e in entries)

    def test_board_other_month_still_reports_today(self, client, engineer_headers):
        today = clock.today()
        _report(
            client, engineer_headers,
            start_date=today.isoformat(), end_date=today.isoformat(),
        )
        resp = client.get(
            "/api/leave/board", headers=engineer_headers, params={"month": "2026-03"}
        )
        data = resp.json()["data"]
        assert data["month"] == "2026-03"
        assert len(data["out_today"]) == 1  # today strip independent of viewed month

    def test_board_includes_adjacent_month_grid_days(self, client, engineer_headers):
        # 29-30 Jun 2026 (Mon-Tue) appear as lead cells in July 2026's Monday-start grid
        _report(client, engineer_headers, start_date="2026-06-29", end_date="2026-06-30")
        resp = client.get(
            "/api/leave/board", headers=engineer_headers, params={"month": "2026-07"}
        )
        assert len(resp.json()["data"]["entries"]) == 1

    def test_summary_clamps_year_boundary(self, client, engineer_headers):
        # Mon 28 Dec 2026 - Fri 1 Jan 2027: 4 weekdays in 2026, 1 in 2027
        _report(client, engineer_headers, start_date="2026-12-28", end_date="2027-01-01")
        t26 = client.get(
            "/api/leave/summary", headers=engineer_headers, params={"year": 2026}
        ).json()["data"]["totals"]
        t27 = client.get(
            "/api/leave/summary", headers=engineer_headers, params={"year": 2027}
        ).json()["data"]["totals"]
        assert t26["annual"] == 4.0
        assert t27["annual"] == 1.0

    def test_list_filter_by_range(self, client, engineer_headers):
        _report(client, engineer_headers)
        resp = client.get(
            "/api/leave", headers=engineer_headers,
            params={"date_from": "2026-08-04", "date_to": "2026-08-30"},
        )
        assert len(resp.json()["data"]) == 1
        resp = client.get(
            "/api/leave", headers=engineer_headers,
            params={"date_from": "2026-09-01"},
        )
        assert len(resp.json()["data"]) == 0
