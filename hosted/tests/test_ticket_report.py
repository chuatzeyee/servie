"""The report, the weekly e-mail and the figures of the summary picture against the self-hosted server's."""

from __future__ import annotations

import json
from datetime import date, datetime, timedelta, timezone

import pytest

from app.models import Role
from harness.stack import token_of
from in_deno import in_deno
from test_ticket_insight import SHAPES, spans
from tests.conftest import make_user
from ticket_data import fill, know_exclusions

BASE = "/api/tickets"
NOON = datetime(2026, 10, 7, 4, tzinfo=timezone.utc)
TEAMS = ("", "IT", "Unassigned", "Apps, École ,,", "Nobody")


@pytest.fixture(autouse=True)
def _in_the_order_of_their_numbers(monkeypatch):
    """Of two weekdays with as many tickets the e-mail names the one that was read first, and the
    self-hosted server asks for no order. The function's is by number, so that it always says the same."""
    from app.routes import ticket_reports

    read = ticket_reports._rows
    monkeypatch.setattr(ticket_reports, "_rows", lambda *of: sorted(read(*of), key=lambda found: found[0].id))


@pytest.fixture()
def ann(client, db_session):
    return make_user(db_session, "ann@example.com", role=Role.admin)


def ask(same_answer, user, query: str) -> dict | None:
    """The report where both servers give the same one, and its e-mail."""
    report = same_answer(user, f"{BASE}/report?{query}")
    email = same_answer(user, f"{BASE}/weekly-email?{query}")
    if report.status_code == 200 and email.status_code == 200:
        assert email.json()["data"] == report.json()["data"]["email"]
        return report.json()["data"]
    return None


@pytest.mark.parametrize("fy", [1, 4, 10])
@pytest.mark.parametrize("shape", SHAPES)
def test_every_period_of_every_shape(ann, db_session, set_profile, freeze, same_answer, shape, fy):
    set_profile(timezone="Asia/Manila", fy_start_month=fy)
    freeze(NOON)
    end, options = date(2026, 10, 6) - timedelta(days=fy), SHAPES[shape]
    fill(db_session, ann, fy, end - timedelta(days=options["days"] - 1), **options)
    know_exclusions(db_session)
    for at, (a, b) in enumerate(spans(end)):
        for teams in ("", TEAMS[at % len(TEAMS)]):
            ask(same_answer, ann, f"date_from={a}&date_to={b}&teams={teams}")


def test_the_names_are_the_organisations_own(ann, db_session, freeze, same_answer, client):
    """And a report that was read before they changed does not stay."""
    freeze(NOON)
    fill(db_session, ann, 1, date(2026, 9, 1), 30, 300)
    names = {"short_name": "Tech {Desk}", "weekly_recipient": "Director {n}", "weekly_label": "Friday update",
             "dataset_labels": {"interaction": "Counter visits", "incident": "Tickets {pct}"}}
    before = ask(same_answer, ann, "")
    same_answer(ann, "/api/settings", "PATCH", json=names)
    after = ask(same_answer, ann, "")
    assert after["email"]["body"].startswith("Director {n},") and "Tech {Desk}" in after["email"]["body"] and before != after
    picture = client.get(f"{BASE}/mobile-summary", headers={"Authorization": f"Bearer {token_of(ann.email)}"}).json()["data"]
    assert picture["short_name"] == "Tech {Desk}" and picture["file_name"] == "tech_desk_ticket_summary_2026-09-01_2026-09-30.png"


@pytest.mark.parametrize("query", ["date_from=x", "date_to=2026-13-01", "date_from=2026-10-02&date_to=2026-10-01", "", "date_to=2026-10-01",
                                   "date_from=2026-10-01&date_to=2026-10-01"])
def test_what_is_refused_and_what_is_missing(ann, same_answer, query):
    for path in ("report", "weekly-email", "mobile-summary"):
        same_answer(ann, f"{BASE}/{path}?{query}")


LAYOUT = """
import { layoutOf } from "/summary-picture/layout.ts";
import { drawingOf } from "/summary-picture/drawing.ts";
export default (summaries) => summaries.map((summary) => ({ layout: layoutOf(summary), drawing: drawingOf(layoutOf(summary)) }));
"""


def _shape(op: tuple) -> dict:
    """One of mobile_png's operations as summary-picture/drawing.ts has it."""
    kind, *of = op
    if kind == "text":
        return {"kind": "text", **dict(zip(("x", "y", "text", "size", "color", "weight", "align"), of))}
    if kind == "rect":
        return {"kind": "rect", **dict(zip(("x", "y", "width", "height", "color", "radius"), of))}
    return {"kind": "arrow", "points": [list(p) for p in of[0]], "color": of[1]} if kind == "poly" else {"kind": "line", "y": of[0]}


def _python_picture(monkeypatch, summary: dict) -> tuple[dict, dict]:
    """The layout and every shape that the self-hosted server draws, with the height of its page."""
    from app import mobile_png

    drawn = {}
    monkeypatch.setattr(mobile_png._Canvas, "render", lambda canvas: drawn.update(shapes=[_shape(op) for op in canvas.ops], height=canvas.y) or b"")
    mobile_png.render_report(summary["report"], summary["teams"])
    return mobile_png.summary_layout(summary["report"], summary["teams"]), drawn


def test_the_picture_has_the_same_shapes_in_the_same_places(client, ann, db_session, freeze, monkeypatch):
    """Drawn from the function's figures by the page, and by the self-hosted server from the same."""
    freeze(NOON)
    fill(db_session, ann, 8, date(2026, 1, 1), 279, 2600, uploads=2)
    fill(db_session, ann, 9, date(2026, 9, 14), 7, 40, datasets=("incident",), systems=("jira",))
    summaries = []
    for at, (a, b) in enumerate(spans(date(2026, 10, 6))):
        for teams in ("", TEAMS[at % len(TEAMS)]):
            answer = client.get(f"{BASE}/mobile-summary?date_from={a}&date_to={b}&teams={teams}", headers={"Authorization": f"Bearer {token_of(ann.email)}"})
            if answer.status_code == 200:
                summaries.append(answer.json()["data"])
    assert len(summaries) > 20
    for summary, mine in zip(summaries, in_deno(LAYOUT, summaries), strict=True):
        assert "email" not in summary["report"]
        layout, drawn = _python_picture(monkeypatch, summary)
        assert mine["layout"] == json.loads(json.dumps(layout))
        assert mine["drawing"]["height"] == pytest.approx(drawn["height"]) and mine["drawing"]["width"] == 1080
        assert len(mine["drawing"]["shapes"]) == len(drawn["shapes"])
        for a_shape, b_shape in zip(mine["drawing"]["shapes"], drawn["shapes"]):
            assert a_shape.keys() == b_shape.keys()
            for key, value in b_shape.items():
                same = pytest.approx(value) if isinstance(value, (int, float)) else value
                assert a_shape[key] == same, (key, a_shape, b_shape)
