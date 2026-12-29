"""Of the modules tickets, ticket_import, ticket_rules and ticket_exclusions."""

from __future__ import annotations

import json
import uuid
from datetime import date, datetime

from sqlalchemy import text

from app.models import ImportMapping, TicketBatch, TicketExclusion, TicketGapAck, TicketRow, TicketRule

COLUMNS = ["Number", "Description"]
PLAN = {"kind": "tickets", "filename": "a.xlsx", "system": "servicenow", "dataset": "incident", "order": None, "match": None, "skipped": 0, "rows": 0, "ignored": [],
        "sheets": [{"sheet": 0, "fields": ["number", "description"], "columns": [0, 1], "missing": []}]}


def rows(db, admin, mark):
    batch = TicketBatch(filename=f"{mark}-tickets.xlsx", dataset="incident", row_count=1, uploaded_by_id=admin.id)
    rule = TicketRule(kind="topic", pattern=f"{mark} broke", label=f"Topic {mark}", priority=1)
    ack = TicketGapAck(dataset="incident", date_from=date(2026, 1, 1), date_to=date(2026, 1, 9), reason=mark, created_by_id=admin.id)
    db.add_all([batch, rule, ack, TicketExclusion(topic=f"Excluded {mark}", created_by_id=admin.id),
                ImportMapping(system="other", header_hash=mark, mapping=json.dumps({"number": mark}), date_order="iso", dataset="incident")])
    db.flush()
    row = TicketRow(batch_id=batch.id, number=mark, opened=datetime(2026, 6, 2, 9), description=f"{mark} broke, install {mark}", team=f"Team {mark}",
                    topic=f"Topic {mark}", department=f"Department {mark}")
    db.add(row)
    db.flush()
    started = str(uuid.uuid4())
    db.execute(text("insert into ticket_imports (id, user_id, plan, rows) values (:id, :user, :plan, 0)"),
               {"id": started, "user": admin.id, "plan": json.dumps({**PLAN, "filename": mark})})
    return {"batch_id": batch.id, "rule_id": rule.id, "ack_id": ack.id, "row_id": row.id, "import_id": started}


RULE = {"kind": "topic", "pattern": "new one", "label": "New", "priority": 1}
_COLUMN = {"filled": True, "day_first": False, "month_first": False, "dates": None}
BODIES = {
    "POST /api/tickets/rules": lambda ids: RULE,
    "PUT /api/tickets/rules/{rule_id}": lambda ids: RULE,
    "POST /api/tickets/rules/preview": lambda ids: {**RULE, "rule_id": ids["rule_id"]},
    "POST /api/tickets/rules/test": lambda ids: {"text": "The printer is down"},
    "POST /api/tickets/coverage/acks": lambda ids: {"dataset": "incident", "date_from": "2026-01-01", "date_to": "2026-01-09", "reason": "x"},
    "PUT /api/tickets/exclusions": lambda ids: {"topics": ["Offboarding"]},
    "POST /api/tickets/import/match": lambda ids: {"system": "other", "columns": [{"name": "Number", "dates": None}]},
    "POST /api/tickets/import/start": lambda ids: {
        "id": str(uuid.uuid4()), "filename": "a.xlsx", "skipped": 0, "sheets": [{"rows": 1, "columns": [{"name": name, **_COLUMN} for name in COLUMNS]}]},
    "POST /api/tickets/import/{import_id}/parts/{part}": lambda ids: {"sheet": 0, "rows": [["INC1", "VPN"]], "names": []},
    # forms with a file, which the function does not take: tests/test_ticket_import.py sends real ones
    "POST /api/tickets/upload": lambda ids: {},
    "POST /api/tickets/import/inspect": lambda ids: {},
}
NOT_IDENTIFIERS = {
    "POST /api/tickets/import/{import_id}/parts/{part}": {"part": "the place of a part in its import"},
    "POST /api/tickets/import/start": {"id": "a number that the browser has made up"},
}
