"""ServiceNow satisfaction survey answers (asmt_metric_result exports) for the CSAT trend.

The Send to SVCLand bookmark exports one row per answered question. Column labels of
dot-walked fields vary between instances ("Instance.Taken on", "Taken on"), so headers are
matched loosely. A re-sent answer replaces the earlier copy (same instance and question).
"""

from __future__ import annotations

import re
from collections.abc import Callable, Sequence
from datetime import datetime
from typing import Any

from sqlalchemy import select, tuple_
from sqlalchemy.orm import Session

from app.models import SurveyResult, TicketPerson
from app.ticket_people import TextCleaner

LOOKUP_CHUNK = 400
WORDING = ("question", "survey")
TICKET_NUMBER = re.compile(r"\b[A-Z]{2,}\d{4,}\b")
SHORT_NUMBER = re.compile(r"(?<![\w@.-])[A-Z#-]*\d+(?![\w@.-])")
TEXT = {"instance": 40, "question": 300, "survey": 160, "ticket": 40}

# (field, test on the normalised header); the first field a header passes wins, so the
# specific tests ("metric type", "metric min") come before the bare "metric"
_MATCHERS: tuple[tuple[str, Callable[[str], bool]], ...] = (
    ("value", lambda h: h.endswith("actual value")),
    ("taken", lambda h: h.endswith("taken on")),
    ("ticket", lambda h: "trigger" in h or h.endswith("task")),
    ("survey", lambda h: "metric type" in h or h in ("survey", "assessment")),
    ("low", lambda h: h == "min" or h.endswith(" min")),
    ("high", lambda h: h == "max" or h.endswith(" max")),
    ("question", lambda h: h in ("metric", "question") or h.endswith(" question")),
    ("instance", lambda h: h in ("instance", "assessment instance")),
    ("created", lambda h: h == "created"),
)


def _norm(header: Any) -> str:
    return " ".join(str(header or "").replace(".", " ").lower().split())


def survey_columns(header: Sequence[Any]) -> dict[str, int] | None:
    """Field -> column index for a survey export; None when the sheet is not one."""
    columns: dict[str, int] = {}
    for i, name in enumerate(_norm(h) for h in header):
        field = next((f for f, test in _MATCHERS if name and test(name)), None)
        if field and field not in columns:
            columns[field] = i
    return columns if {"value", "instance", "question"} <= set(columns) else None


def _number(value: Any) -> float | None:
    try:
        return float(str(value).replace(",", "")) if value not in (None, "") else None
    except ValueError:
        return None


def survey_answer(columns: dict[str, int], row: tuple, when: Callable[[Any], datetime | None]) -> dict | None:
    def cell(field: str) -> Any:
        i = columns.get(field)
        return row[i] if i is not None and i < len(row) else None

    value = _number(cell("value"))
    if value is None or value < 0:  # ServiceNow stores -1 for text, date and skipped answers
        return None
    out = {f: str(cell(f) or "").strip()[:limit] for f, limit in TEXT.items()}
    # a Document ID exports as "Incident: INC0012399"; keep the number, which tickets are keyed by
    number = TICKET_NUMBER.search(out["ticket"])
    number = number or SHORT_NUMBER.search(out["ticket"])
    out["ticket"] = number.group(0) if number else ""  # a survey can be about a person instead
    if not out["instance"] or not out["question"]:
        return None
    return {**out, "value": value, "low": _number(cell("low")), "high": _number(cell("high")),
            "taken_at": when(cell("taken")) or when(cell("created"))}


def without_names(db: Session, answers: Sequence[dict]) -> list[dict]:
    """The answers with people taken out of the wording, before any is stored."""
    cleaner = TextCleaner((), db.scalars(select(TicketPerson.uin)))
    clean = {t: cleaner.clean(t) for t in {a[f] for a in answers for f in WORDING}}
    return [{**a, **{f: clean[a[f]] for f in WORDING}} for a in answers]


def save_answers(db: Session, answers: Sequence[dict]) -> tuple[int, int]:
    """Insert new answers and replace re-sent ones; (new, updated). The caller commits."""
    answers = without_names(db, answers)
    latest = {(a["instance"], a["question"]): a for a in answers}
    keys = list(latest)
    updated = 0
    for i in range(0, len(keys), LOOKUP_CHUNK):
        chunk = keys[i : i + LOOKUP_CHUNK]
        stmt = select(SurveyResult).where(
            tuple_(SurveyResult.instance, SurveyResult.question).in_(chunk))
        known = {(r.instance, r.question): r for r in db.scalars(stmt)}
        for key in chunk:
            row = known.get(key)
            if row is None:
                db.add(SurveyResult(**latest[key]))
            else:
                for field, value in latest[key].items():
                    setattr(row, field, value)
        db.flush()  # after which the session lets go of them
        updated += len(known)
    return len(latest) - updated, updated
