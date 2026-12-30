"""Ticket Analyser rules workbench: rules CRUD (shipped defaults are disable-only),
hit counts, preview, test, Re-classify, data quality, AI assist and the startup
seed-sync."""

from __future__ import annotations

import logging
import threading
from collections import Counter, defaultdict
from collections.abc import Sequence
from dataclasses import asdict
from datetime import timedelta
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field, TypeAdapter
from sqlalchemy import Select, bindparam, func, select
from sqlalchemy.orm import Session

from app import clock, pack
from app.access import Level, require_access
from app.ai.openai_api import ServiceError, UnreadableReply, reason
from app.audit import log_action
from app.db import get_db
from app.envelope import ok
from app.migrations import RELABEL_LOCK, one_at_a_time
from app.models import AppMeta, TicketRow, TicketRule, User
from app.schemas import LocalDateTime, TicketRuleIn, TicketRuleOut
from app.ticket_people import without_marks
from app.ticket_store import (
    PRESERVED_SOURCES,
    _top_moves,
    classify_rows,
    compiled_rules,
    explain_payload,
    parse_day,
    parse_scope,
    scoped_select,
)
from app.ticket_taxonomy import context_topics, norm_group, topic_class
from app.tickets import (
    CLASSIFIER_VERSION,
    SOFTWARE_TOPIC,
    Compiled,
    Pattern,
    classify,
    Explanation,
    Rule,
    _compile,
    _explain_application,
    explain,
    rule_pattern,
    stopped,
)

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/tickets", tags=["tickets"])

tickets_view = require_access("tickets", Level.view)
tickets_edit = require_access("tickets", Level.edit)
tickets_manage = require_access("tickets", Level.manage)

CLASSIFIER_VERSION_KEY = "ticket_classifier_version"
MAX_SAMPLES = 8
SAMPLE_CHARS = 200
MAX_REPEATED = 20
AI_CHUNK = 40  # tickets per provider call
DAYS = Query(365, ge=1, le=3650, description="evaluate tickets opened in the last N days")
_LOCAL_ISO = TypeAdapter(LocalDateTime | None)


class RulePreviewIn(TicketRuleIn):
    rule_id: int | None = None  # set when previewing an edit of an existing rule


class RuleTestIn(BaseModel):
    text: str = Field(default="", max_length=4000)
    incident_type: str = Field(default="", max_length=200)
    category: str = Field(default="", max_length=200)
    subcategory: str = Field(default="", max_length=200)


# ---------- startup seed-sync ----------


def _sync_default_rules(db: Session) -> bool:
    """Add missing shipped rules and drop retired ones; True when anything changed.
    Keyed by (kind, pattern) so user-edited or disabled rules are never touched."""
    rules = db.scalars(select(TicketRule)).all()
    changed = False
    for r in rules:
        if (r.kind, r.pattern, r.label) in pack.value("RETIRED_DEFAULTS"):
            db.delete(r)
            changed = True
    existing = {(r.kind, r.pattern) for r in rules}
    for kind, pattern, label, priority in pack.value("DEFAULT_RULES"):
        if (kind, pattern) not in existing:
            db.add(TicketRule(kind=kind, pattern=pattern, label=label, priority=priority))
            changed = True
    return changed


RECLASSIFY_CHUNK = 1000
# small tables relabel inline in milliseconds; only big ones risk the warm-up timeout
BACKGROUND_MIN_ROWS = 5000


def relabel_all_rows(db: Session) -> int:
    """Relabel every row in id-ordered chunks with plain Core UPDATEs.

    No ORM flush, so a row deleted mid-run (e.g. a batch removed by another
    instance) cannot abort startup, and memory stays bounded on large tables.
    AI/manual labels are preserved; team is always refreshed."""
    compiled = compiled_rules(db)
    t = TicketRow.__table__
    relabel = t.update().where(t.c.id == bindparam("rid")).values(
        kind=bindparam("k"), topic=bindparam("tp"), application=bindparam("ap"), team=bindparam("tm")
    )
    team_only = t.update().where(t.c.id == bindparam("rid")).values(team=bindparam("tm"))
    cols = (t.c.id, t.c.description, t.c.incident_type, t.c.category, t.c.subcategory,
            t.c.assignment_group, t.c.label_source)
    last = done = 0
    while True:
        rows = db.execute(select(*cols).where(t.c.id > last).order_by(t.c.id).limit(RECLASSIFY_CHUNK)).all()
        if not rows:
            return done
        full, teams = [], []
        for r in rows:
            team = norm_group(r.assignment_group)
            if r.label_source in PRESERVED_SOURCES:
                teams.append({"rid": r.id, "tm": team})
                continue
            c = classify(r.description, r.incident_type, r.category, r.subcategory, compiled)
            full.append({"rid": r.id, "k": c.kind, "tp": c.topic, "ap": c.application, "tm": team})
        if full:
            db.execute(relabel, full)
        if teams:
            db.execute(team_only, teams)
        db.commit()
        done += len(rows)
        last = rows[-1].id


def _store_version(db: Session) -> None:
    meta = db.get(AppMeta, CLASSIFIER_VERSION_KEY)
    if meta is None:
        db.add(AppMeta(key=CLASSIFIER_VERSION_KEY, value=str(CLASSIFIER_VERSION)))
    else:
        meta.value = str(CLASSIFIER_VERSION)
    db.commit()


def _version_is_current(db: Session) -> bool:
    meta = db.get(AppMeta, CLASSIFIER_VERSION_KEY)
    return meta is not None and meta.value == str(CLASSIFIER_VERSION)


def _reclassify_in_background(rules_changed: bool) -> None:
    import app.db as db_module

    try:
        with one_at_a_time(db_module.engine, RELABEL_LOCK), db_module.SessionLocal() as db:
            if not rules_changed and _version_is_current(db):
                return  # another process did it while this one waited
            n = relabel_all_rows(db)
            _store_version(db)
            logger.info("startup reclassify finished: %d rows", n)
    except Exception:  # noqa: BLE001 - background job must log, never kill the app
        logger.exception("startup reclassify failed; will retry on next start")


def seed_ticket_rules(db: Session, background: bool = False) -> None:
    """Sync shipped rules; reclassify all rows when rules or the classifier changed.

    background=True (app startup) runs the reclassify on a daemon thread so the
    site answers its warm-up probe immediately instead of timing out."""
    rules_changed = _sync_default_rules(db)
    if not rules_changed and _version_is_current(db):
        return
    db.commit()
    # never on SQLite, which takes one writer at a time
    big = db.scalar(select(func.count(TicketRow.id))) > BACKGROUND_MIN_ROWS
    if background and big and db.get_bind().dialect.name != "sqlite":
        threading.Thread(target=_reclassify_in_background, args=(rules_changed,), daemon=True).start()
        return
    relabel_all_rows(db)
    _store_version(db)


# ---------- shared helpers ----------


def period_select(scope: str = "", date_from: str = "", date_to: str = "") -> Select:
    """FastAPI dependency: deduped (row, dataset) select for a scope and date range."""
    return scoped_select(
        parse_scope(scope), parse_day(date_from, "date_from"), parse_day(date_to, "date_to")
    )


def _window_rows(db: Session, days: int) -> list[TicketRow]:
    """Deduped rows (every dataset) opened in the last `days` days, newest first."""
    since = clock.today() - timedelta(days=days)
    stmt = scoped_select("", since, None).order_by(TicketRow.opened.desc(), TicketRow.id)
    return [row for row, _dataset in db.execute(stmt).all()]


def _explain_row(row: TicketRow, compiled: Compiled) -> Explanation:
    return explain(row.description, row.incident_type, row.category, row.subcategory, compiled)


def _is_shipped(kind: str, pattern: str) -> bool:
    return any((kind, pattern) == (k, p) for k, p, _label, _priority in pack.value("DEFAULT_RULES"))


def _rule_out(rule: TicketRule) -> dict[str, Any]:
    out = TicketRuleOut.model_validate(rule)
    return out.model_copy(update={"shipped": _is_shipped(rule.kind, rule.pattern)}).model_dump()


def _get_rule(db: Session, rule_id: int) -> TicketRule:
    rule = db.get(TicketRule, rule_id)
    if rule is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Rule not found")
    return rule


def _ensure_new_pattern(db: Session, kind: str, pattern: str) -> None:
    """Two rules with one (kind, pattern) would blur the shipped flag and seed-sync."""
    clash = db.scalar(
        select(TicketRule.id).where(TicketRule.kind == kind, TicketRule.pattern == pattern)
    )
    if clash is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, "A rule with this pattern already exists")


# ---------- rules CRUD ----------


@router.get("/rules")
def list_rules(user: User = Depends(tickets_view), db: Session = Depends(get_db)) -> dict:
    rules = db.scalars(select(TicketRule).order_by(TicketRule.kind, TicketRule.priority, TicketRule.id)).all()
    return ok([_rule_out(r) for r in rules])


@router.post("/rules", status_code=status.HTTP_201_CREATED)
def create_rule(
    body: TicketRuleIn, user: User = Depends(tickets_manage), db: Session = Depends(get_db)
) -> dict:
    _ensure_new_pattern(db, body.kind, body.pattern)
    rule = TicketRule(**body.model_dump())
    db.add(rule)
    db.flush()
    log_action(db, user.id, "create_ticket_rule", "ticket_rule", rule.id)
    db.commit()
    return ok(_rule_out(rule))


@router.put("/rules/{rule_id}")
def update_rule(
    rule_id: int,
    body: TicketRuleIn,
    user: User = Depends(tickets_manage),
    db: Session = Depends(get_db),
) -> dict:
    rule = _get_rule(db, rule_id)
    if (body.kind, body.pattern) != (rule.kind, rule.pattern):
        if _is_shipped(rule.kind, rule.pattern):
            raise HTTPException(
                status.HTTP_409_CONFLICT,
                "You can't change the pattern of a shipped rule. Disable it and add a new one",
            )
        _ensure_new_pattern(db, body.kind, body.pattern)
    for field, value in body.model_dump().items():
        setattr(rule, field, value)
    log_action(db, user.id, "update_ticket_rule", "ticket_rule", rule.id)
    db.commit()
    return ok(_rule_out(rule))


@router.delete("/rules/{rule_id}")
def delete_rule(
    rule_id: int, user: User = Depends(tickets_manage), db: Session = Depends(get_db)
) -> dict:
    rule = _get_rule(db, rule_id)
    if _is_shipped(rule.kind, rule.pattern):
        raise HTTPException(
            status.HTTP_409_CONFLICT, "You can't delete a shipped rule. Disable it instead"
        )
    log_action(db, user.id, "delete_ticket_rule", "ticket_rule", rule.id, {"label": rule.label})
    db.delete(rule)
    db.commit()
    return ok()


# ---------- hits / preview / test ----------


@router.get("/rules/hits")
def rule_hits(
    days: int = DAYS, user: User = Depends(tickets_view), db: Session = Depends(get_db)
) -> dict:
    """Per rule id: rows whose label that rule decided (first match wins)."""
    compiled = compiled_rules(db)
    hits: Counter = Counter()
    for row in _window_rows(db, days):
        e = _explain_row(row, compiled)
        hits.update({r.id for r in (e.topic_rule, e.app_rule) if r is not None})
    return ok({rule_id: hits[rule_id] for rule_id in db.scalars(select(TicketRule.id))})


def _candidate_rules(db: Session, body: RulePreviewIn) -> tuple[Compiled, list[Pattern]]:
    """The enabled rule set as it would be after saving `body`, plus the only
    patterns whose rows can get a different label from it: the candidate's and,
    when editing, the edited rule's current one."""
    if body.rule_id is not None:
        _get_rule(db, body.rule_id)
    current = [entry for entries in compiled_rules(db).values() for entry in entries]
    edited = [pat for pat, rule in current if rule.id == body.rule_id]
    rules = [rule for _pat, rule in current if rule.id != body.rule_id]
    if body.enabled:
        rules.append(Rule(body.kind, body.pattern, body.label, body.priority, body.rule_id))
    return _compile(rules), [rule_pattern(body.kind, body.pattern), *edited]


def _too_slow(pattern: str) -> HTTPException:
    return HTTPException(
        status.HTTP_422_UNPROCESSABLE_ENTITY,
        f"This pattern takes too long to check: {pattern}. Avoid a repeat inside another repeat, as in (a+)+.",
    )


def _sample(row: TicketRow, before: str, after: str) -> dict[str, Any]:
    return {
        "number": row.number,
        "opened": _LOCAL_ISO.dump_python(row.opened),
        "description": (row.description or "")[:SAMPLE_CHARS],
        "from": before,
        "to": after,
    }


def _preview(
    rows: Sequence[TicketRow], kind: str, compiled: Compiled, patterns: list[Pattern]
) -> dict:
    """Stored label vs the label the candidate rule set gives, in the rule's own
    dimension (topic or application), for rows the edit can affect (`patterns`,
    candidate first); AI/manual labels never change."""
    candidate, *edited = patterns
    changed: list[tuple[TicketRow, str, str]] = []
    unchanged_hits: list[tuple[TicketRow, str, str]] = []
    matches = 0
    for row in rows:
        desc = without_marks((row.description or "").strip())
        hit = bool(candidate.search(desc))
        matches += hit
        if not hit and not any(p.search(desc) for p in edited):
            continue  # the edit cannot change this row's label
        before = row.topic if kind == "topic" else row.application
        after = before
        if row.label_source not in PRESERVED_SOURCES:
            e = _explain_row(row, compiled)
            after = e.topic if kind == "topic" else e.application
        if before != after:
            changed.append((row, before, after))
        elif hit:
            unchanged_hits.append((row, before, after))
    moves = Counter((before, after) for _row, before, after in changed)
    return {
        "scanned": len(rows),
        "matches": matches,
        "changes": len(changed),
        "moves": _top_moves(moves),
        "samples": [_sample(*t) for t in (changed + unchanged_hits)[:MAX_SAMPLES]],
    }


@router.post("/rules/preview")
def preview_rule(
    body: RulePreviewIn,
    days: int = DAYS,
    user: User = Depends(tickets_manage),
    db: Session = Depends(get_db),
) -> dict:
    compiled, patterns = _candidate_rules(db, body)
    out = _preview(_window_rows(db, days), body.kind, compiled, patterns)
    if getattr(patterns[0], "stopped", False):
        raise _too_slow(body.pattern)
    return ok(out)


@router.post("/rules/test")
def try_rules(
    body: RuleTestIn, user: User = Depends(tickets_edit), db: Session = Depends(get_db)
) -> dict:
    """Classify free text with the enabled rules and show which signal decided each label."""
    compiled = compiled_rules(db)
    e = explain(body.text, body.incident_type, body.category, body.subcategory, compiled)
    if slow := stopped(compiled):
        raise _too_slow(slow[0].pattern)
    return ok({"kind": e.kind, "topic": e.topic, "application": e.application, "trace": explain_payload(e)})


# ---------- Re-classify ----------


@router.post("/reclassify")
def reclassify_all(user: User = Depends(tickets_manage), db: Session = Depends(get_db)) -> dict:
    stats = classify_rows(db, db.scalars(select(TicketRow)).all())
    log_action(
        db, user.id, "reclassify_tickets", "ticket_batch", None, {"rows": stats.reclassified}
    )
    db.commit()
    return ok(asdict(stats))


# ---------- data quality ----------


def _ai_candidate_filter(stmt: Select) -> Select:
    """Rows the regex rules could not classify (fallback topics, or software rows
    with Application == Unspecified) that AI or a person has not labelled yet."""
    return stmt.where(
        TicketRow.description != "",
        TicketRow.label_source.not_in(PRESERVED_SOURCES),
        (TicketRow.topic == "Other")
        | TicketRow.topic.like("General %")
        | TicketRow.topic.like("% (from category)")
        | ((TicketRow.topic == SOFTWARE_TOPIC) & (TicketRow.application == "Unspecified")),
    )


def _count(db: Session, stmt: Select) -> int:
    return db.scalar(select(func.count()).select_from(stmt.subquery())) or 0


def _repeated_texts(rows: Sequence[TicketRow]) -> list[dict[str, Any]]:
    """Descriptions seen at least twice (case/whitespace-insensitive), most frequent first."""
    groups: dict[str, Counter] = defaultdict(Counter)
    for row in rows:
        text = " ".join((row.description or "").split())
        if text:
            groups[text.lower()][text] += 1
    repeated = [
        (sum(forms.values()), forms.most_common(1)[0][0])
        for forms in groups.values()
        if sum(forms.values()) >= 2
    ]
    repeated.sort(key=lambda t: (-t[0], t[1]))
    return [{"text": text[:SAMPLE_CHARS], "count": n} for n, text in repeated[:MAX_REPEATED]]


@router.get("/quality")
def quality(
    stmt: Select = Depends(period_select),
    user: User = Depends(tickets_view),
    db: Session = Depends(get_db),
) -> dict:
    fallback = [row for row, _ds in db.execute(stmt) if topic_class(row.topic) == "fallback"]
    by_label = sorted(Counter(r.topic for r in fallback).items(), key=lambda kv: (-kv[1], kv[0]))
    return ok({
        "fallback_by_label": [{"label": label, "count": n} for label, n in by_label],
        "repeated": _repeated_texts(fallback),
        "ai_candidates": _count(db, _ai_candidate_filter(stmt)),
    })


# ---------- AI assist ----------


def _ai_provider() -> Any:
    from app.ai.provider import get_provider

    provider = get_provider()
    if provider.name == "local":
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST,
            "AI assist needs an AI provider configured: Azure (AI_PROVIDER=azure) or another service (AI_PROVIDER=openai)",
        )
    return provider


def _classify_chunk(provider: Any, chunk: Sequence[TicketRow], topics: list[str]) -> list[dict]:
    tickets = [{"id": r.id, "description": r.description} for r in chunk]
    try:
        return provider.classify_tickets(tickets, topics)
    except Exception as exc:  # one bad chunk must not kill the run
        logger.warning(  # no traceback: the client library's message can quote the key
            "AI classify failed for a chunk of %d tickets (ids %d..%d): %s",
            len(chunk), chunk[0].id, chunk[-1].id, reason(exc),
        )
        if isinstance(exc, ServiceError):
            raise
        return []


def _apply_ai(row: TicketRow, result: dict, compiled: Compiled) -> None:
    """AI decides kind and topic; the application is the AI's when it names one,
    otherwise what the rules tag for the new topic (apps live on every ticket)."""
    topic = result["topic"]
    app = result.get("application", "")
    if not app or topic in context_topics():
        app, _source, _rule = _explain_application(row.description.strip(), topic, compiled)
    row.kind, row.topic, row.application = result["kind"], topic, app
    row.label_source = "ai"


def _ai_classify_rows(db: Session, candidates: Sequence[TicketRow]) -> dict[str, int | bool]:
    provider = _ai_provider()
    if not candidates:
        return {"candidates": 0, "updated": 0, "incomplete": False}
    topics = sorted(set(db.scalars(select(TicketRule.label).where(TicketRule.kind == "topic"))))
    compiled = compiled_rules(db)
    by_id = {r.id: r for r in candidates}
    updated, failed = 0, False
    for start in range(0, len(candidates), AI_CHUNK):
        try:
            results = _classify_chunk(provider, candidates[start : start + AI_CHUNK], topics)
        except UnreadableReply:
            failed = True
            continue
        except ServiceError:  # down, refusing or out of time: keep what it labelled and stop asking
            failed = True
            break
        for result in results:
            row = by_id.get(result["id"])
            if row is not None:
                _apply_ai(row, result, compiled)
                updated += 1
    if failed and not updated:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE,
                            "The AI service did not answer. The tickets keep their labels.")
    return {"candidates": len(candidates), "updated": updated, "incomplete": failed}


@router.get("/ai-classify/candidates")
def ai_candidates(
    stmt: Select = Depends(period_select),
    user: User = Depends(tickets_manage),
    db: Session = Depends(get_db),
) -> dict:
    return ok({"count": _count(db, _ai_candidate_filter(stmt))})


@router.post("/ai-classify")
def ai_classify(
    stmt: Select = Depends(period_select),
    user: User = Depends(tickets_manage),
    db: Session = Depends(get_db),
) -> dict:
    result = _ai_classify_rows(db, db.scalars(_ai_candidate_filter(stmt)).all())
    log_action(db, user.id, "ai_classify_tickets", "ticket_batch", None, result)
    db.commit()
    return ok(result)
