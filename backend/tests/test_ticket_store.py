from datetime import date, datetime, timedelta, timezone

import pytest
from fastapi import HTTPException
from sqlalchemy import select

from app import starter
from app.models import AppMeta, TicketBatch, TicketRow, TicketRule, User
from app.schemas import TicketRowOut, TicketRuleOut
from app.ticket_insights import _fetch, _is_open, build_insight_with_cut
from app.ticket_store import (
    TicketFilters,
    apply_filters,
    backfill_team,
    classify_rows,
    compiled_rules,
    dataset_bounds,
    hides_context,
    open_clause,
    parse_scope,
    scoped_select,
    ticket_filters,
)
from app.ticket_taxonomy import hidden_topics
from tests.conftest import make_user
from tests.test_ticket_insights import PREV_WEEK, TODAY, WEEK, _rows, _seed


def _batch(db, dataset="incident"):
    user = db.scalar(select(User)) or make_user(db, "up@example.com")
    b = TicketBatch(filename="x.xlsx", dataset=dataset, row_count=0, uploaded_by_id=user.id)
    db.add(b)
    db.commit()
    return b


def _row(db, b, number, desc, opened=datetime(2026, 7, 6, 9), **kw):
    fields = dict(
        caller="", department="", incident_type="IT Systems", category="", subcategory="",
        state="Closed", assignment_group="Example IT", assigned_to="", kind="Issue",
        topic="", application="",
    )
    fields.update(kw)
    r = TicketRow(batch_id=b.id, number=number, opened=opened, description=desc, **fields)
    db.add(r)
    db.commit()
    return r


@pytest.fixture(autouse=True)
def group_rule(monkeypatch):
    """The starter pack has no GROUP_RULES of its own: "Example IT" is the team IT."""
    monkeypatch.setattr(starter, "GROUP_RULES", ((r"^Example (\w+)", r"\1"),))


@pytest.fixture()
def seeded(db_session):
    """db_session with the shipped rules, as on a started app."""
    from app.routes.ticket_rules import seed_ticket_rules

    seed_ticket_rules(db_session)
    return db_session


def _numbers(db, stmt):
    return sorted(r[0].number for r in db.execute(stmt).all())


# ---------- LocalDateTime / TicketRowOut ----------


def test_local_datetime_serializes_without_zone(db_session):
    b = _batch(db_session)
    r = _row(db_session, b, "INC1", "printer jam", opened=datetime(2026, 7, 6, 23, 30))
    out = TicketRowOut.model_validate(r).model_dump(mode="json")
    assert out["opened"] == "2026-07-06T23:30:00"


def test_local_datetime_keeps_wall_clock_of_aware_values():
    local = timezone(timedelta(hours=8))
    base = dict(id=1, number="INC1", caller="", department="", incident_type="", category="",
                subcategory="", description="", state="", priority="", assignment_group="",
                team="", assigned_to="", location="", kind="Issue", topic="",
                application="", label_source="rule", resolved_at=None, closed_at=None)
    # PostgreSQL timestamptz hands naive-local values back tagged with the session zone
    for aware in (datetime(2026, 7, 6, 23, 30, tzinfo=timezone.utc),
                  datetime(2026, 7, 6, 23, 30, tzinfo=local)):
        out = TicketRowOut(**base, opened=aware).model_dump(mode="json")
        assert out["opened"] == "2026-07-06T23:30:00"


def test_ticket_row_out_carries_contract_fields(db_session):
    b = _batch(db_session)
    r = _row(db_session, b, "INC1", "printer jam", topic="Printer Issue", priority="3 - Moderate",
             opened=datetime(2026, 7, 6, 9), resolved_at=datetime(2026, 7, 7, 10, 30),
             closed_at=datetime(2026, 7, 9, 9))
    out = TicketRowOut.model_validate(r).model_dump(mode="json")
    assert out["family"] == "Hardware & Devices"
    assert out["resolution_hours"] == 25.5  # resolved_at wins over closed_at
    assert out["resolved_at"] == "2026-07-07T10:30:00"
    assert out["closed_at"] == "2026-07-09T09:00:00"
    assert (out["dataset"], out["label_source"], out["priority"]) == ("", "rule", "3 - Moderate")
    assert "team" in out


def test_resolution_hours_falls_back_to_closed_and_rejects_negative(db_session):
    b = _batch(db_session)
    closed = _row(db_session, b, "INC1", "x", closed_at=datetime(2026, 7, 6, 21))
    backwards = _row(db_session, b, "INC2", "x", resolved_at=datetime(2026, 7, 5, 9))
    missing = _row(db_session, b, "INC3", "x")
    no_opened = _row(db_session, b, "INC4", "x", opened=None, closed_at=datetime(2026, 7, 6))
    hours = [TicketRowOut.model_validate(r).resolution_hours
             for r in (closed, backwards, missing, no_opened)]
    assert hours == [12.0, None, None, None]


def test_ticket_rule_out_defaults_not_shipped():
    rule = TicketRule(id=1, kind="topic", pattern="x", label="X", priority=1, enabled=True)
    assert TicketRuleOut.model_validate(rule).shipped is False


# ---------- classify_rows / compiled_rules / backfill ----------


def test_classify_rows_preserves_ai_and_manual(seeded):
    db_session = seeded
    b = _batch(db_session)
    ai = _row(db_session, b, "INC1", "printer jam", topic="AI Topic", label_source="ai")
    manual = _row(db_session, b, "INC3", "printer jam", topic="Hand Label", label_source="manual")
    rule = _row(db_session, b, "INC2", "printer jam")
    stats = classify_rows(db_session, [ai, manual, rule])
    assert ai.topic == "AI Topic" and manual.topic == "Hand Label"
    assert rule.topic == "Printer Issue"
    assert stats.preserved == 2 and stats.changed == 1 and stats.reclassified == 1
    assert stats.moves == [{"from": "", "to": "Printer Issue", "count": 1}]
    assert rule.team == "IT" and ai.team == "IT"


def test_classify_rows_counts_only_real_changes(seeded):
    db_session = seeded
    b = _batch(db_session)
    same = _row(db_session, b, "INC1", "printer jam", topic="Printer Issue")
    stats = classify_rows(db_session, [same])
    assert (stats.reclassified, stats.changed, stats.moves) == (1, 0, [])


def test_compiled_rules_use_enabled_db_rules_with_ids(db_session):
    on = TicketRule(kind="topic", pattern="gizmo", label="Gizmo", priority=1, enabled=True)
    off = TicketRule(kind="topic", pattern="widget", label="Widget", priority=1, enabled=False)
    db_session.add_all([on, off])
    db_session.commit()
    compiled = compiled_rules(db_session)
    assert [(r.label, r.id) for _p, r in compiled["topic"]] == [("Gizmo", on.id)]


def test_backfill_team_fills_only_empty_teams(db_session):
    b = _batch(db_session)
    empty = _row(db_session, b, "INC1", "x", team="")
    kept = _row(db_session, b, "INC2", "x", team="Custom")
    blank_group = _row(db_session, b, "INC3", "x", team="", assignment_group="")
    assert backfill_team(db_session) == 1
    db_session.expire_all()
    assert (empty.team, kept.team, blank_group.team) == ("IT", "Custom", "")
    assert backfill_team(db_session) == 0


# ---------- scoped_select / filters ----------


def test_scoped_select_keeps_latest_row_per_number(db_session):
    b1, b2 = _batch(db_session), _batch(db_session)
    _row(db_session, b1, "INC1", "old text")
    _row(db_session, b2, "INC1", "new text")
    rows = db_session.execute(scoped_select("", None, None)).all()
    assert [r[0].description for r in rows] == ["new text"]
    assert rows[0][1] == "incident"


def test_scoped_select_scope_and_inclusive_dates(db_session):
    inc, walk = _batch(db_session), _batch(db_session, "interaction")
    _row(db_session, inc, "INC1", "x", opened=datetime(2026, 7, 6, 23, 30))
    _row(db_session, inc, "INC2", "x", opened=datetime(2026, 7, 7, 0, 0))
    _row(db_session, inc, "INC3", "x", opened=datetime(2026, 7, 5, 23, 59))
    _row(db_session, walk, "IMS1", "x", opened=datetime(2026, 7, 6, 8))
    day = date(2026, 7, 6)
    assert _numbers(db_session, scoped_select("", day, day)) == ["IMS1", "INC1"]
    assert _numbers(db_session, scoped_select("incident", day, None)) == ["INC1", "INC2"]
    assert _numbers(db_session, scoped_select("interaction", None, None)) == ["IMS1"]


def test_parse_scope_rejects_unknown():
    assert [parse_scope(s) for s in ("", "interaction", "incident")] == ["", "interaction", "incident"]
    with pytest.raises(HTTPException) as exc:
        parse_scope("bogus")
    assert exc.value.status_code == 400


def test_family_filter_selects_member_topics(db_session):
    b = _batch(db_session)
    _row(db_session, b, "INC1", "x", topic="Printer Issue")
    _row(db_session, b, "INC2", "y", topic="Email Issue")
    stmt = apply_filters(db_session, scoped_select("", None, None), TicketFilters(family="Hardware & Devices"))
    assert [r[0].number for r in db_session.execute(stmt).all()] == ["INC1"]


def test_unknown_family_matches_nothing(db_session):
    b = _batch(db_session)
    _row(db_session, b, "INC1", "x", topic="Printer Issue")
    stmt = apply_filters(db_session, scoped_select("", None, None), TicketFilters(family="Nope"))
    assert db_session.execute(stmt).all() == []


def test_field_filters_combine(db_session):
    b = _batch(db_session)
    _row(db_session, b, "INC1", "x", topic="Printer Issue", application="", team="IT",
         kind="Issue", department="HR", state="Closed", priority="3")
    _row(db_session, b, "INC2", "x", topic="Printer Issue", application="Tableau", team="Network",
         kind="Enquiry", department="Finance", state="Open", priority="1")
    base = scoped_select("", None, None)
    cases = {
        "INC1": [TicketFilters(team="IT"), TicketFilters(kind="Issue"),
                 TicketFilters(department="HR"), TicketFilters(state="Closed"),
                 TicketFilters(priority="3")],
        "INC2": [TicketFilters(application="Tableau"), TicketFilters(topic="Printer Issue", team="Network")],
    }
    for want, filters in cases.items():
        for f in filters:
            assert _numbers(db_session, apply_filters(db_session, base, f)) == [want], f
    assert _numbers(db_session, apply_filters(db_session, base, TicketFilters())) == ["INC1", "INC2"]


def test_ticket_filters_dependency_builds_frozen_filters():
    f = ticket_filters(topic="Printer Issue", team="IT")
    assert f == TicketFilters(topic="Printer Issue", team="IT")
    with pytest.raises(AttributeError):
        f.topic = "x"


def test_dataset_bounds(db_session):
    inc = _batch(db_session)
    _row(db_session, inc, "INC1", "x", opened=datetime(2026, 6, 1, 9))
    _row(db_session, inc, "INC2", "x", opened=datetime(2026, 7, 13, 23, 30))
    _row(db_session, inc, "INC3", "x", opened=None)
    assert dataset_bounds(db_session) == {
        "interaction": (None, None),
        "incident": (date(2026, 6, 1), date(2026, 7, 13)),
    }


# ---------- seed-sync ----------


def test_seed_sync_reclassifies_on_version_change_preserving_ai(seeded):
    from app.routes.ticket_rules import seed_ticket_rules

    db_session = seeded  # shipped rules + current classifier version stored
    b = _batch(db_session)
    stale = _row(db_session, b, "INC1", "Cannot print to the level 5 printer", topic="Old Label")
    ai = _row(db_session, b, "INC2", "Cannot print to the level 5 printer", topic="AI Topic",
              label_source="ai")

    seed_ticket_rules(db_session)  # nothing new, version current: labels untouched
    assert stale.topic == "Old Label"

    db_session.get(AppMeta, "ticket_classifier_version").value = "1"
    db_session.commit()
    seed_ticket_rules(db_session)
    db_session.expire_all()
    assert stale.topic == "Printer Issue"
    assert ai.topic == "AI Topic"
    assert db_session.get(AppMeta, "ticket_classifier_version").value == "2"


# ---------- shared Analyser filters (topics, applications, open_only) ----------

SPAN = (date(2026, 7, 6), date(2026, 7, 6))


def test_open_clause_agrees_with_the_insight_rule(db_session):
    states = ["New", "In Progress", "On Hold", "Resolved", "Closed Complete", "Cancelled", "", "closed"]
    _seed(db_session, [
        ("incident", f"INC{i}", datetime(2026, 7, 6, 9), "Printer Issue", "Issue", {"state": s})
        for i, s in enumerate(states)
    ])
    got = {r.state for r in db_session.scalars(select(TicketRow).where(open_clause())).all()}
    assert got == {s for s in states if _is_open(s)}


def test_several_topics_and_applications_filter_with_in(db_session):
    _seed(db_session, [
        ("incident", "INC1", datetime(2026, 7, 6, 9), "Printer", "Issue", {"application": "Tableau"}),
        ("incident", "INC2", datetime(2026, 7, 6, 9), "Login", "Issue", {"application": ""}),
        ("incident", "INC3", datetime(2026, 7, 6, 9), "Email", "Issue", {"application": "Outlook"}),
    ])
    f = TicketFilters(topics=("Printer", "Email"))
    assert {t.topic for t in _fetch(db_session, "", SPAN, f)} == {"Printer", "Email"}
    f = TicketFilters(topics=("Printer", "Email"), applications=("Outlook",))
    assert {t.topic for t in _fetch(db_session, "", SPAN, f)} == {"Email"}


def test_open_only_keeps_open_tickets(db_session):
    _seed(db_session, [
        ("incident", "INC1", datetime(2026, 7, 6, 9), "Printer", "Issue", {"state": "New"}),
        ("incident", "INC2", datetime(2026, 7, 6, 9), "Login", "Issue", {"state": "Closed"}),
    ])
    f = TicketFilters(open_only=True)
    got = _fetch(db_session, "", SPAN, f)
    assert got and all(_is_open(t.state) for t in got)


def test_a_context_topic_named_in_topics_is_not_hidden():
    ctx = next(iter(hidden_topics()))
    assert hides_context("hide", TicketFilters(topics=(ctx,))) is False
    assert hides_context("hide", TicketFilters(topics=("Printer",))) is True


def test_default_filters_change_nothing(db_session):
    """TicketFilters() still produces the same totals and topic ranking for a seeded week."""
    _seed(db_session, _rows(2, date(2026, 7, 6)) + _rows(1, date(2026, 7, 9), kind="Enquiry")
          + _rows(3, PREV_WEEK))
    data, _cut = build_insight_with_cut(db_session, "", WEEK[0], WEEK[1], "prev", "hide",
                                        TicketFilters(), today=TODAY)
    assert data["totals"]["total"] == 3
    assert data["totals"]["issues"] == 2
    assert data["totals"]["enquiries"] == 1
    assert data["totals"]["prev"]["total"] == 3
    assert [(r["label"], r["count"]) for r in data["topics"]] == [("Printer Issue", 3)]


def test_module_doc_names_only_the_explore_query_s_real_readers():
    # /facets counts over scoped_select + apply_noise, not the explore query
    import app.ticket_store as ticket_store

    assert "/facets" not in ticket_store.__doc__ and "/rows, /download" in ticket_store.__doc__
