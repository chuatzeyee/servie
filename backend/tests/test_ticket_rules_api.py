import logging
from datetime import datetime, timedelta

import pytest
from sqlalchemy import func, select

from app import starter
from app.models import TicketBatch, TicketRow, TicketRule, User
from tests.conftest import make_user
from tests.ticket_fixtures import upload

API = "/api/tickets"
RECENT = datetime.now().replace(microsecond=0) - timedelta(days=10)
GIZMO = "The gizmotron dashboard shows stale data since yesterday"  # rules: General Issue
TONER = "Please replace the toner cartridge on level 3"
PRINTER_PATTERN = next(p for k, p, label, _ in starter.DEFAULT_RULES if label == "Printer Issue")


def _batch(db, dataset="incident"):
    user = db.scalar(select(User)) or make_user(db, "up@example.com")
    b = TicketBatch(filename="x.xlsx", dataset=dataset, row_count=0, uploaded_by_id=user.id)
    db.add(b)
    db.commit()
    return b


def _row(db, b, number, desc, topic="General Issue", opened=RECENT, **kw):
    fields = dict(
        caller="", department="", incident_type="IT Systems", category="", subcategory="",
        state="Closed", assignment_group="IT", assigned_to="", kind="Issue", application="",
    )
    fields.update(kw)
    r = TicketRow(batch_id=b.id, number=number, opened=opened, description=desc, topic=topic,
                  **fields)
    db.add(r)
    db.commit()
    return r


def _rules(client, headers):
    return client.get(f"{API}/rules", headers=headers).json()["data"]


def _printer_rule(client, headers):
    return next(r for r in _rules(client, headers) if r["pattern"] == PRINTER_PATTERN)


def _rule_body(rule, **changes):
    body = {k: rule[k] for k in ("kind", "pattern", "label", "priority", "enabled")}
    return {**body, **changes}


def _create_rule(client, headers, pattern, label, priority=1, kind="topic"):
    body = {"kind": kind, "pattern": pattern, "label": label, "priority": priority}
    resp = client.post(f"{API}/rules", headers=headers, json=body)
    assert resp.status_code == 201, resp.text
    return resp.json()["data"]


class FakeAzure:
    name = "azure"

    def __init__(self, fail=False):
        self.fail = fail
        self.seen: list[int] = []

    def classify_tickets(self, tickets, topics):
        if self.fail:
            raise RuntimeError("model timed out")
        self.seen.extend(t["id"] for t in tickets)
        return [
            {"id": t["id"], "kind": "Issue", "topic": "Dashboard Data Issue", "application": ""}
            for t in tickets
        ]


@pytest.fixture()
def fake_azure(monkeypatch):
    import app.ai.provider as provider_mod

    provider = FakeAzure()
    monkeypatch.setattr(provider_mod, "get_provider", lambda: provider)
    return provider


# ---------- rules list / CRUD ----------


def test_rules_flag_shipped_defaults(client, manager_headers):
    custom = _create_rule(client, manager_headers, r"\bgizmotron\b", "Gizmotron")
    assert custom["shipped"] is False

    rules = _rules(client, manager_headers)
    shipped = {(k, p) for k, p, _l, _pr in starter.DEFAULT_RULES}
    for r in rules:
        assert r["shipped"] is ((r["kind"], r["pattern"]) in shipped), r
    assert sum(r["shipped"] for r in rules) == len(shipped)
    assert next(r for r in rules if r["id"] == custom["id"])["shipped"] is False


def test_rules_crud_and_reclassify(client, manager_headers, db_session):
    upload(client, manager_headers)
    bad = client.post(
        f"{API}/rules",
        headers=manager_headers,
        json={"kind": "app", "pattern": "([", "label": "Broken", "priority": 1},
    )
    assert bad.status_code == 422

    _create_rule(client, manager_headers, r"\btableau\b", "Tableau Problem")
    assert client.post(f"{API}/reclassify", headers=manager_headers).status_code == 200
    topics = db_session.scalars(select(TicketRow.topic).where(TicketRow.number == "INC001"))
    assert list(topics) == ["Tableau Problem"]


def test_create_rule_rejects_duplicate_pattern(client, manager_headers):
    resp = client.post(
        f"{API}/rules",
        headers=manager_headers,
        json={"kind": "topic", "pattern": PRINTER_PATTERN, "label": "Copy", "priority": 1},
    )
    assert resp.status_code == 409


def test_shipped_rule_delete_and_pattern_change_rejected(client, manager_headers, db_session):
    from app.routes.ticket_rules import seed_ticket_rules

    printer = _printer_rule(client, manager_headers)
    assert printer["shipped"] is True

    resp = client.delete(f"{API}/rules/{printer['id']}", headers=manager_headers)
    assert resp.status_code == 409
    for change in ({"pattern": r"\bprinter\b"}, {"kind": "app"}):
        resp = client.put(
            f"{API}/rules/{printer['id']}", headers=manager_headers,
            json=_rule_body(printer, **change),
        )
        assert resp.status_code == 409, change
    assert _printer_rule(client, manager_headers) == printer

    seed_ticket_rules(db_session)  # nothing was removed, so nothing is re-added
    count = db_session.scalar(
        select(func.count()).select_from(TicketRule).where(TicketRule.pattern == PRINTER_PATTERN)
    )
    assert count == 1

    custom = _create_rule(client, manager_headers, r"\bgizmotron\b", "Gizmotron")
    resp = client.put(
        f"{API}/rules/{custom['id']}", headers=manager_headers,
        json=_rule_body(custom, pattern=r"\bgizmo\w*"),
    )
    assert resp.status_code == 200
    assert client.delete(f"{API}/rules/{custom['id']}", headers=manager_headers).status_code == 200


def test_shipped_rule_label_edit_allowed(client, manager_headers, db_session):
    from app.routes.ticket_rules import seed_ticket_rules

    printer = _printer_rule(client, manager_headers)
    resp = client.put(
        f"{API}/rules/{printer['id']}", headers=manager_headers,
        json=_rule_body(printer, label="Printer / Scanner", priority=34, enabled=False),
    )
    assert resp.status_code == 200
    data = resp.json()["data"]
    assert (data["label"], data["priority"], data["enabled"], data["shipped"]) == (
        "Printer / Scanner", 34, False, True,
    )

    seed_ticket_rules(db_session)  # an edited shipped rule must not be duplicated
    rows = db_session.scalars(select(TicketRule).where(TicketRule.pattern == PRINTER_PATTERN))
    assert [r.label for r in rows] == ["Printer / Scanner"]


def test_seed_sync_adds_missing_default_rules(client, manager_headers, db_session):
    from app.routes.ticket_rules import seed_ticket_rules

    victim = db_session.scalar(select(TicketRule).where(TicketRule.label == "Tableau"))
    db_session.delete(victim)  # e.g. a row lost before shipped rules were delete-protected
    db_session.commit()

    seed_ticket_rules(db_session)  # non-empty table must still gain missing defaults
    assert any(r["label"] == "Tableau" for r in _rules(client, manager_headers))


def test_rules_require_manager(client, engineer_headers):
    resp = client.post(
        f"{API}/rules",
        headers=engineer_headers,
        json={"kind": "app", "pattern": "x", "label": "X", "priority": 1},
    )
    assert resp.status_code == 403


# ---------- hits / preview / test ----------


def test_rule_hits_count_first_matching_rule(client, manager_headers, db_session):
    toner = _create_rule(client, manager_headers, r"\btoner\b", "Toner Replacement")
    printer = _printer_rule(client, manager_headers)
    b = _batch(db_session)
    _row(db_session, b, "INC1", "printer toner is empty")  # custom rule wins (priority 1)
    _row(db_session, b, "INC2", "the printer is jammed")
    _row(db_session, b, "INC3", "printer offline again", opened=RECENT - timedelta(days=400))
    _row(db_session, b, "INC3", "printer offline", opened=RECENT - timedelta(days=401))

    hits = client.get(f"{API}/rules/hits", headers=manager_headers).json()["data"]
    assert hits[str(toner["id"])] == 1
    assert hits[str(printer["id"])] == 1
    assert set(hits) == {str(r["id"]) for r in _rules(client, manager_headers)}

    wide = client.get(f"{API}/rules/hits?days=500", headers=manager_headers).json()["data"]
    assert wide[str(printer["id"])] == 2  # INC3 counted once: deduped to its latest row


def test_preview_counts_matches_changes_and_moves(client, manager_headers, db_session):
    b = _batch(db_session)
    long_toner = TONER + " " + "x" * 300
    _row(db_session, b, "INC1", long_toner)  # stale label: the rule set has changed since
    _row(db_session, b, "INC2", TONER)
    _row(db_session, b, "INC3", GIZMO)
    _row(db_session, b, "INC4", TONER, topic="Toner Run", label_source="ai")
    _row(db_session, b, "INC5", TONER, opened=RECENT - timedelta(days=400))
    _row(db_session, b, "INC6", GIZMO, topic="Retired Topic")  # stale, but not this rule's doing

    body = {"kind": "topic", "pattern": r"\btoner\b", "label": "Printer Issue", "priority": 1,
            "enabled": True}
    resp = client.post(f"{API}/rules/preview", headers=manager_headers, json=body)
    assert resp.status_code == 200, resp.text
    data = resp.json()["data"]
    assert (data["scanned"], data["matches"], data["changes"]) == (5, 3, 2)
    assert data["moves"] == [{"from": "General Issue", "to": "Printer Issue", "count": 2}]
    samples = {s["number"]: s for s in data["samples"]}
    assert [s["number"] for s in data["samples"]][:2] in (["INC1", "INC2"], ["INC2", "INC1"])
    assert (samples["INC1"]["from"], samples["INC1"]["to"]) == ("General Issue", "Printer Issue")
    assert len(samples["INC1"]["description"]) == 200
    assert samples["INC1"]["opened"] == RECENT.isoformat()
    assert len(data["samples"]) <= 8

    wide = client.post(f"{API}/rules/preview?days=500", headers=manager_headers, json=body)
    assert wide.json()["data"]["scanned"] == 6


def test_preview_with_rule_id_replaces_the_edited_rule(client, manager_headers, db_session):
    printer = _printer_rule(client, manager_headers)
    b = _batch(db_session)
    _row(db_session, b, "INC1", "the printer is jammed", topic="Printer Issue")

    body = {**_rule_body(printer, enabled=False), "rule_id": printer["id"]}
    data = client.post(f"{API}/rules/preview", headers=manager_headers, json=body).json()["data"]
    assert (data["matches"], data["changes"]) == (1, 1)
    assert data["moves"] == [{"from": "Printer Issue", "to": "General Issue", "count": 1}]

    missing = {**body, "rule_id": 999999}
    resp = client.post(f"{API}/rules/preview", headers=manager_headers, json=missing)
    assert resp.status_code == 404


def test_preview_app_rule_moves_applications(client, manager_headers, db_session):
    b = _batch(db_session)
    _row(db_session, b, "INC1", GIZMO)
    body = {"kind": "app", "pattern": r"\bgizmotron\b", "label": "Gizmotron", "priority": 1,
            "enabled": True}
    data = client.post(f"{API}/rules/preview", headers=manager_headers, json=body).json()["data"]
    assert data["moves"] == [{"from": "", "to": "Gizmotron", "count": 1}]


def test_preview_is_manager_only(client, engineer_headers):
    body = {"kind": "topic", "pattern": "x", "label": "X", "priority": 1, "enabled": True}
    resp = client.post(f"{API}/rules/preview", headers=engineer_headers, json=body)
    assert resp.status_code == 403


def test_rule_test_returns_trace(client, engineer_headers):
    resp = client.post(
        f"{API}/rules/test", headers=engineer_headers,
        json={"text": "Unable to open Tableau, it crashes on start"},
    )
    assert resp.status_code == 200, resp.text
    data = resp.json()["data"]
    trace = data["trace"]
    assert (data["kind"], data["topic"], data["application"]) == (
        trace["kind"]["value"], trace["topic"]["value"], trace["application"]["value"],
    )
    assert data["application"] == "Tableau"
    assert trace["kind"]["source"] == "issue-words"
    assert trace["application"]["source"] == "rule"
    ref = trace["application"]["rule"]
    assert isinstance(ref["id"], int)
    assert (ref["kind"], ref["label"]) == ("app", "Tableau")
    assert set(ref) == {"id", "kind", "pattern", "label", "priority"}

    fallback = client.post(
        f"{API}/rules/test", headers=engineer_headers,
        json={"text": "", "category": "Hardware", "subcategory": "Laptop"},
    ).json()["data"]
    assert fallback["topic"] == "Hardware / Laptop (from category)"
    assert fallback["trace"]["topic"] == {
        "value": "Hardware / Laptop (from category)",
        "source": "no-description",
        "rule": None,
    }


# ---------- reclassify ----------


def test_reclassify_is_manager_only(client, engineer_headers, manager_headers):
    assert client.post(f"{API}/reclassify", headers=engineer_headers).status_code == 403
    assert client.post(f"{API}/reclassify", headers=manager_headers).status_code == 200


def test_reclassify_aggregate(client, manager_headers):
    upload(client, manager_headers)
    r = client.post(f"{API}/reclassify", headers=manager_headers)
    assert r.status_code == 200
    data = r.json()["data"]
    assert data["reclassified"] == 3
    assert (data["changed"], data["preserved"], data["moves"]) == (0, 0, [])


def test_reclassify_preserves_ai_labels_and_reports_moves(client, manager_headers, db_session):
    b = _batch(db_session)
    _row(db_session, b, "INC1", TONER)
    _row(db_session, b, "INC2", TONER)
    ai = _row(db_session, b, "INC3", TONER, topic="Toner Run", label_source="ai")

    data = client.post(f"{API}/reclassify", headers=manager_headers).json()["data"]
    assert (data["reclassified"], data["changed"], data["preserved"]) == (2, 2, 1)
    assert data["moves"] == [{"from": "General Issue", "to": "Printer Issue", "count": 2}]
    db_session.refresh(ai)
    assert (ai.topic, ai.label_source) == ("Toner Run", "ai")


# ---------- quality / AI ----------


def test_quality_lists_fallback_labels_and_repeated_texts(client, engineer_headers, db_session):
    b = _batch(db_session)
    _row(db_session, b, "INC1", "Need help with the thing")
    _row(db_session, b, "INC2", "need  help with the THING ")
    _row(db_session, b, "INC3", "Need help with the thing")
    _row(db_session, b, "INC4", "laptop fan noisy",
         topic="Hardware / Laptop (from category)")
    _row(db_session, b, "INC5", TONER, topic="Printer Issue")
    _row(db_session, b, "INC6", "unique words here")
    _row(db_session, b, "INC7", "Need help with the thing", opened=datetime(2020, 1, 6, 9))
    walkups = _batch(db_session, dataset="interaction")
    _row(db_session, walkups, "IMS1", "Need help with the thing")

    since = (RECENT - timedelta(days=30)).date().isoformat()
    resp = client.get(
        f"{API}/quality", headers=engineer_headers,
        params={"scope": "incident", "date_from": since, "date_to": ""},
    )
    assert resp.status_code == 200, resp.text
    data = resp.json()["data"]
    assert data["fallback_by_label"] == [
        {"label": "General Issue", "count": 4},
        {"label": "Hardware / Laptop (from category)", "count": 1},
    ]
    assert data["repeated"] == [{"text": "Need help with the thing", "count": 3}]
    assert data["ai_candidates"] == 5

    every = client.get(f"{API}/quality", headers=engineer_headers).json()["data"]
    assert every["repeated"] == [{"text": "Need help with the thing", "count": 5}]


def test_ai_classify_is_manager_only_and_marks_source(
    client, manager_headers, engineer_headers, db_session, fake_azure
):
    b = _batch(db_session)
    target = _row(db_session, b, "INC1", GIZMO)
    old = _row(db_session, b, "INC2", GIZMO, opened=RECENT - timedelta(days=60))
    _row(db_session, b, "INC3", GIZMO, topic="Earlier AI Topic", label_source="ai")
    _row(db_session, b, "INC4", TONER, topic="Printer Issue")
    period = {"date_from": (RECENT - timedelta(days=1)).date().isoformat(),
              "date_to": RECENT.date().isoformat()}

    assert client.post(f"{API}/ai-classify", headers=engineer_headers,
                       params=period).status_code == 403
    assert client.get(f"{API}/ai-classify/candidates", headers=engineer_headers,
                      params=period).status_code == 403

    count = client.get(f"{API}/ai-classify/candidates", headers=manager_headers, params=period)
    assert count.json()["data"] == {"count": 1}
    resp = client.post(f"{API}/ai-classify", headers=manager_headers, params=period)
    assert resp.status_code == 200, resp.text
    assert resp.json()["data"] == {"candidates": 1, "updated": 1, "incomplete": False}
    assert fake_azure.seen == [target.id]

    db_session.refresh(target)
    db_session.refresh(old)
    assert (target.topic, target.label_source) == ("Dashboard Data Issue", "ai")
    assert (old.topic, old.label_source) == ("General Issue", "rule")

    client.post(f"{API}/reclassify", headers=manager_headers)
    db_session.refresh(target)
    assert target.topic == "Dashboard Data Issue"  # AI labels survive Re-classify


def test_ai_classify_keeps_rule_application_when_ai_names_none(
    client, manager_headers, db_session, fake_azure
):
    b = _batch(db_session)
    row = _row(db_session, b, "INC1", "Tableau gizmotron dashboard shows stale data")
    client.post(f"{API}/ai-classify", headers=manager_headers)
    db_session.refresh(row)
    assert (row.topic, row.application, row.label_source) == (
        "Dashboard Data Issue", "Tableau", "ai",
    )


def test_ai_classify_logs_failed_chunks(client, manager_headers, db_session, fake_azure, caplog):
    fake_azure.fail = True
    b = _batch(db_session)
    _row(db_session, b, "INC1", GIZMO)
    with caplog.at_level(logging.WARNING, logger="app.routes.ticket_rules"):
        resp = client.post(f"{API}/ai-classify", headers=manager_headers)
    assert resp.json()["data"] == {"candidates": 1, "updated": 0, "incomplete": False}
    assert any("AI classify" in r.getMessage() for r in caplog.records)


def test_ai_classify_requires_azure(client, manager_headers):
    upload(client, manager_headers)
    resp = client.post(f"{API}/ai-classify?scope=incident", headers=manager_headers)
    assert resp.status_code == 400
    assert "Azure" in str(resp.json())


# ---------- patterns that take for ever ----------


def test_an_endless_pattern_is_stopped_and_left_out_of_the_run(monkeypatch, caplog):
    import time

    from app import tickets as engine

    monkeypatch.setattr(engine, "TEXT_SECONDS", 0.05)
    compiled = engine._compile([engine.Rule("topic", r"(?:(?:a{1,900}){1,900}){1,900}b", "Endless", 1, 7),
                                engine.Rule("topic", "printer", "Printer", 2, 8)])
    start = time.monotonic()
    for _ in range(50):
        assert engine.classify("a" * 5000 + " printer", "", "", "", compiled).topic == "Printer"
    assert time.monotonic() - start < 5
    assert [r.id for r in engine.stopped(compiled)] == [7] and caplog.text.count("takes too long") == 1


def test_the_time_of_a_whole_run_is_limited_too(monkeypatch):
    from app import tickets as engine

    monkeypatch.setattr(engine, "RUN_SECONDS", 0.0)
    pattern = engine.WrittenPattern("printer")
    assert pattern.search("printer") and not pattern.search("printer")


def test_shipped_patterns_run_as_they_always_did():
    import re

    from app import starter
    from app.tickets import WrittenPattern, rule_pattern

    kind, pattern, *_ = starter.DEFAULT_RULES[0]
    assert isinstance(rule_pattern(kind, pattern), re.Pattern)
    assert isinstance(rule_pattern(kind, "x" + pattern), WrittenPattern)


def test_an_endless_pattern_is_refused_by_name_where_it_is_tried(client, manager_headers, engineer_headers, monkeypatch):
    from app import tickets as engine

    monkeypatch.setattr(engine, "TEXT_SECONDS", 0.05)
    endless = r"(?:(?:a{1,900}){1,900}){1,900}b"
    rule = {"kind": "topic", "pattern": endless, "label": "Endless", "priority": 1}
    assert client.post("/api/tickets/rules", json=rule, headers=manager_headers).status_code == 201
    resp = client.post("/api/tickets/rules/test", json={"text": "a" * 4000}, headers=engineer_headers)
    assert resp.status_code == 422 and endless in resp.json()["detail"]


def test_a_pattern_only_the_other_engine_takes_is_refused(client, manager_headers):
    for pattern in (r"\p{L}+", "(a", r"(?<=a+)b"):
        rule = {"kind": "topic", "pattern": pattern, "label": "X", "priority": 1}
        assert client.post("/api/tickets/rules", json=rule, headers=manager_headers).status_code == 422, pattern
