"""IT help chatbot: managers import the ServiceNow knowledge-base export; anyone signed in asks
questions, answered from the matching articles and resolved tickets' notes (app.kb)."""

from __future__ import annotations

import json
import logging
import re
from collections import Counter
from collections.abc import Callable, Iterable, Iterator
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import threading
from threading import Lock
from typing import Annotated, Literal
from urllib.parse import quote

from fastapi import APIRouter, Depends, Form, HTTPException, Request, UploadFile, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field, StringConstraints
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app import clock, pack
from app.access import Level, _modules_off, has, require_access
from app.ai import chat, openai_api
from app.audit import log_action
from app.chat_stats import run_tool, stats_brief, tools
from app.config import get_settings
from app.db import get_db
from app.envelope import ok
from app.kb import CONTEXT_CHARS, MAX_FILE, Article, Index, Passage, chunks, cull, scrub, tokens
from app.limiter import limiter
from app.models import AppMeta, ChatQuestion, KbArticle, TicketBatch, TicketRow, User
from app.org_profile import get_profile, ticket_words
from app.ticket_presets import ticket_ref

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/chatbot", tags=["chatbot"])

ask_view = require_access("ask", Level.view)
ask_edit = require_access("ask", Level.edit)
ask_manage = require_access("ask", Level.manage)

IMPORTED_KEY = "kb_imported_at"
TOP_PASSAGES = 6
SHOWN_SOURCES = 3
MAX_GAPS = 50  # insights: the newest unanswered or unhelpful questions
KEEP_DAYS = 90  # questions are deleted after this; Insights covers at most this window
TOP_CITED = 8
NO_TOOLS = (400, 404, 422, 500, 501)  # how services refuse a request with tools their model cannot use
FAULTS = (404, 500)  # of those, also what a wrong address or model name, or a broken service, gives
NO_FIGURES = "The AI service refused the request for ticket figures."
ANALYSER_HINT = " For ticket figures, open the Ticket Analyser."
CASE_TITLE = "Based on a past resolved case"  # what a viewer without ticket access sees of a ticket
# IMS: walk-ups; also "INC 0012345" and "INC-0012345" as people type them
TICKET_NUMBER = re.compile(r"\b(INC|RITM|REQ|CHG|SCTASK|TASK|PRB|IMS)[ -]?\d+\b", re.IGNORECASE)

Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)]


def no_answer() -> str:
    return f"I could not find this in the IT knowledge base or past tickets. {ticket_words()['no_answer']}"


class Turn(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(max_length=4000)


class AskIn(BaseModel):
    question: Text
    history: list[Turn] = Field(default_factory=list, max_length=8)


# ---------- the search index: built once, then refreshed in the background ----------

# one index per server process
_state: dict = {"key": None, "index": None, "tickets": 0, "busy": False}
_lock = Lock()


def _ticket_passages(db: Session) -> list[Passage]:
    """The latest notes of each ticket that says how it was fixed, without personal data. Only rows
    with notes are read (no grouping over the whole table, which is slow).
    Limit: a ticket whose newest export left the notes blank keeps its earlier notes."""
    rows = db.execute(
        select(TicketBatch.system, TicketRow).join(TicketBatch, TicketBatch.id == TicketRow.batch_id)
        .where(TicketRow.resolution_notes != "").order_by(TicketRow.id))
    latest = {ticket_ref(system, r.number): r for system, r in rows}  # the last upload of each ticket wins
    out = []
    for ref, r in latest.items():
        names = [r.caller, r.assigned_to]
        problem = scrub(r.description, names)
        notes = scrub(r.resolution_notes, names)
        out.append(Passage("ticket", ref, problem[:120], f"Problem: {problem}\nResolution: {notes}"))
    return out


def _version(db: Session) -> tuple:
    """What the index was built from: the last import, the newest ticket row (both indexed lookups) and
    the uploads there are, as one of them can be removed."""
    return (
        db.scalar(select(AppMeta.value).where(AppMeta.key == IMPORTED_KEY)) or "",
        db.scalar(select(func.max(TicketRow.id))) or 0,
        *db.execute(select(func.count(TicketBatch.id), func.max(TicketBatch.created_at))).one(),
    )


def _build(db: Session) -> tuple[tuple, Index, int]:
    key = _version(db)
    passages = [p for a in db.scalars(select(KbArticle)).all() for p in chunks(_as_article(a))]
    tickets = _ticket_passages(db)
    return key, Index(passages + tickets), len(tickets)


def _refresh(bind) -> None:
    try:
        with Session(bind=bind) as db:
            key, index, tickets = _build(db)
        with _lock:
            _state.update(key=key, index=index, tickets=tickets)
    finally:
        with _lock:
            _state["busy"] = False


def _refresh_soon(db: Session) -> None:
    """Rebuild in the background, on the same database as this request; questions meanwhile use
    the index as it was."""
    with _lock:
        if _state["busy"]:
            return
        _state["busy"] = True
    threading.Thread(target=_refresh, args=(db.get_bind(),), name="chatbot-index", daemon=True).start()


def _search_index(db: Session) -> Index:
    """The index. Only the very first question (before warm_index has run) waits for a build; when
    the articles or tickets change, the old index answers while a new one is built."""
    with _lock:
        index, key = _state["index"], _state["key"]
    if index is None:
        key, index, tickets = _build(db)
        with _lock:
            _state.update(key=key, index=index, tickets=tickets)
        return index
    if key != _version(db):
        _refresh_soon(db)
    return index


def warm_index() -> None:
    """At startup, so the first question does not wait for the index."""
    from app.db import SessionLocal

    with SessionLocal() as db:
        _search_index(db)


def _as_article(a: KbArticle) -> Article:
    return Article(a.number, a.title, a.knowledge_base, a.body, a.has_images, a.updated_at, a.valid_to, a.staff_only)


# ---------- routes ----------


@router.get("/status")
@limiter.limit("60/minute")
def chatbot_status(request: Request, user: User = Depends(ask_view), db: Session = Depends(get_db)) -> dict:
    per_kb = dict(db.execute(select(KbArticle.knowledge_base, func.count()).group_by(KbArticle.knowledge_base)).all())
    with _lock:
        tickets = _state["tickets"]  # counted when the index was built: no scan of the ticket table here
    return ok({
        "articles": sum(per_kb.values()),
        "knowledge_bases": per_kb,
        "tickets": tickets,
        "imported_at": db.scalar(select(AppMeta.value).where(AppMeta.key == IMPORTED_KEY)),
        "can_import": has(db, user, "ask", Level.manage),
        "import_asks_readers": not pack.value("KNOWLEDGE_BASES"),  # else those decide
        "servicenow_url": get_profile().ticket_system_url,  # what 'Raise a ticket' opens
        "ticket_form": _ticket_form(),
    })


def _ticket_form() -> dict | None:
    """The portal's incident form, which it fills from sysparm_variable_values."""
    s = get_settings()
    base = get_profile().ticket_system_url
    if not base or not s.servicenow_incident_item:
        return None
    return {"url": f"{base}/sp?id=sc_cat_item&sys_id={quote(s.servicenow_incident_item)}",
            "field": s.servicenow_incident_field}


@router.post("/kb", status_code=status.HTTP_201_CREATED)
@limiter.limit("10/minute")
def import_kb(
    request: Request, file: UploadFile, open_to_all: Annotated[bool, Form()] = False,
    user: User = Depends(ask_manage), db: Session = Depends(get_db),
) -> dict:
    """Replace the articles with those worth keeping from a fresh export (kb_knowledge list, XML).
    `open_to_all` counts only where the pack lists no knowledge bases (app.kb.cull)."""
    if not (file.filename or "").lower().endswith(".xml"):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Choose the XML export of your knowledge base")
    blob = file.file.read(MAX_FILE + 1)
    if len(blob) > MAX_FILE:
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, "This file is over 30 MB. Export fewer articles and try again")
    culled = cull(blob.decode("utf-8", errors="replace"), clock.today(), open_to_all)
    if not culled.articles:
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST,
            "No usable articles in this file. Export the Knowledge Articles list as XML.",
        )
    db.execute(delete(KbArticle))
    db.add_all(KbArticle(**vars(a)) for a in {a.number: a for a in culled.articles}.values())
    stamp = datetime.now(timezone.utc).isoformat(timespec="seconds")
    meta = db.get(AppMeta, IMPORTED_KEY) or AppMeta(key=IMPORTED_KEY)
    meta.value = stamp
    db.add(meta)
    log_action(db, user.id, "import_kb", "kb_article", None, {"kept": len(culled.articles), "dropped": culled.dropped})
    db.commit()
    _refresh_soon(db)
    return ok({"kept": len(culled.articles), "dropped": culled.dropped, "imported_at": stamp})


def _find(db: Session, body: AskIn, full: bool) -> tuple[Index, list[Passage]]:
    index = _search_index(db)
    no_tickets = "tickets" in _modules_off(db)  # switched off: not for the AI service either

    # the index may be older than the last import: what was open then may be for staff now
    open_now = set() if full else set(db.scalars(select(KbArticle.number).where(KbArticle.staff_only.is_(False))))

    def hidden(p: Passage) -> bool:
        if p.kind == "ticket":
            return no_tickets
        return not full and (p.staff_only or p.ref not in open_now)

    found = index.search(body.question, TOP_PASSAGES, hidden)
    previous = next((t.content for t in reversed(body.history) if t.role == "user"), "")
    # a short follow-up ("what about on a Mac?") also searches with the question before it; a
    # longer question that finds nothing is a new topic the knowledge base does not cover
    if not found and previous and len(tokens(body.question)) <= 2:
        found = index.search(f"{body.question} {previous}", TOP_PASSAGES, hidden)
    return index, found


def _viewer(db: Session, user: User) -> tuple[bool, bool]:
    """(stats, full_tickets) from the user's effective access, never from the question: stats
    users may ask for ticket figures; only full-ticket users see ticket numbers, titles and text."""
    full = has(db, user, "tickets", Level.view)
    return full and has(db, user, "ask", Level.manage), full


def _private(found: list[Passage]) -> dict[str, str]:
    """Each ticket found, as CASE1, CASE2... in found order, for a viewer without ticket access."""
    refs = dict.fromkeys(p.ref for p in found if p.kind == "ticket")
    return {ref: f"CASE{i}" for i, ref in enumerate(refs, 1)}


def _fix_only(text: str) -> str:
    """A past case as a viewer without ticket access has the model read it: only how it was fixed,
    with ticket numbers blanked. The last 'Resolution:' wins, so problem wording never slips in."""
    _, sep, fix = text.rpartition("\nResolution: ")
    return TICKET_NUMBER.sub("[ticket]", fix if sep else "")[:CONTEXT_CHARS]


def _for_model(index: Index, found: list[Passage], private: dict[str, str]) -> list[dict]:
    """What the model reads; a private ticket carries its CASE number instead of its ref and title,
    and only its resolution (from the whole passage: context() may cap it before the resolution)."""
    whole = {p.ref: p.text for p in found}
    return [
        {"ref": private[p.ref], "title": CASE_TITLE, "text": _fix_only(whole[p.ref]), "internal": False,
         "private": True}
        if p.ref in private else
        {"ref": p.ref, "title": p.title, "text": p.text, "internal": p.internal}
        for p in index.context(found)
    ]


def _names(ref: str, answer: str) -> bool:
    """The answer cites this source, and not another whose number only begins or ends the same."""
    return re.search(rf"(?<![\w-]){re.escape(ref)}(?![\w-])", answer) is not None


def _cards(found: list[Passage], private: dict[str, str]) -> list[dict]:
    """The sources a person can open, best first, one per article or ticket."""
    base = get_profile().ticket_system_url
    cards: dict[str, dict] = {}
    for p in found:
        if p.ref in private:
            cards.setdefault(p.ref, {"kind": "case", "ref": private[p.ref], "title": CASE_TITLE, "url": None,
                                     "has_images": False})
            continue
        cards.setdefault(p.ref, {
            "kind": p.kind,
            "ref": p.ref,
            "title": p.title,
            "url": f"{base}/kb_view.do?sysparm_article={p.ref}" if base and p.kind == "kb" else None,
            "has_images": p.has_images,
        })
    return list(cards.values())


@dataclass(frozen=True)
class _Plan:
    """How one question is answered, decided before any answer is written."""

    found: list[Passage]
    private: dict[str, str]  # real ticket ref -> CASEn; empty for a viewer with ticket access
    sources: list[dict]  # what the model reads
    stats: bool
    brief: str  # stats_brief when the model gets the stats tools (stats and a model), else ""

    @property
    def answers(self) -> bool:
        """The model is asked: a source was found, or the stats tools may find figures."""
        return bool(self.found or self.brief)

    @property
    def extra_system(self) -> str:
        return "" if self.stats else chat.no_stats()

    def no_answer(self) -> str:
        return no_answer() + ANALYSER_HINT if self.stats else no_answer()


def _plan(db: Session, user: User, body: AskIn) -> _Plan:
    stats, full = _viewer(db, user)
    index, found = _find(db, body, full)
    keyed = chat.ready()
    if not full and not keyed:
        # without the model the reply quotes its source: no ticket, and no steps for support staff
        found = [p for p in found if p.kind != "ticket" and not p.internal]
    private = {} if full else _private(found)
    brief = stats_brief(db, clock.today()) if stats and keyed else ""
    return _Plan(found, private, _for_model(index, found, private), stats, brief)


def _run_tool_on(bind) -> Callable[[str, dict], dict]:
    """The stats tools on a session of their own: the request's session ends before the stream does."""
    def run(name: str, args: dict) -> dict:
        with Session(bind=bind) as s:
            return run_tool(s, name, args)
    return run


def _with_tools(body: AskIn, history: list[dict], plan: _Plan, bind) -> str:
    until = openai_api.time_limit()  # for both calls together
    try:
        return chat.answer_with_tools(body.question, history, plan.sources, extra_system=plan.brief, tools=tools(),
                                      run=_run_tool_on(bind), until=until)
    except openai_api.ServiceError as exc:
        if exc.status not in NO_TOOLS or (exc.status in FAULTS and not plan.found):
            raise
        logger.warning("The chatbot's AI service refused the figures tools (%s)", openai_api.reason(exc))
    # the model cannot call tools, as many local ones cannot: answer from the sources alone
    if not plan.found:
        return NO_FIGURES + ANALYSER_HINT
    return chat.answer(body.question, history, plan.sources, extra_system=chat.no_stats(), until=until)


def _built_in(plan: _Plan, exc: Exception) -> str:
    """The answer when a plain AI service did not give one: the closest match, quoted, but never a
    past case to someone without ticket access, nor an article for support staff only, whose steps are not for
    everyone and which the model is told not to pass on. Empty when there is nothing to quote,
    and always for the Azure addresses, which report the failure instead."""
    logger.warning("The chatbot's AI service did not answer (%s)", openai_api.reason(exc))
    quotable = [s for s in plan.sources if not s.get("private") and not s["internal"]]
    if not quotable or not get_settings().chat_plain:
        return ""
    # cited as the model would, so the page shows the source's card
    return f"{chat.closest(quotable, 'The AI service did not answer')} [{quotable[0]['ref']}]"


@router.post("/ask")
@limiter.limit("20/minute")
def ask(request: Request, body: AskIn, user: User = Depends(ask_edit), db: Session = Depends(get_db)) -> dict:
    plan = _plan(db, user, body)
    if not plan.answers:
        return ok({"answer": plan.no_answer(), "sources": []})
    history = [t.model_dump() for t in body.history]
    try:
        if plan.brief:
            answer = _with_tools(body, history, plan, db.get_bind())
        else:
            answer = chat.answer(body.question, history, plan.sources, extra_system=plan.extra_system)
    except Exception as exc:  # the model is down, slow or refused: say so, never a 500
        answer = _built_in(plan, exc)
        if not answer:
            raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "The AI service did not answer. Try again shortly.") from exc
    cards = _cards(plan.found, plan.private)
    # the sources the answer names; when it names none, the best few
    named = [c for c in cards if _names(c["ref"], answer)]
    return ok({"answer": answer, "sources": named or cards[:SHOWN_SOURCES]})


def _forget_old(db: Session) -> None:
    """Retention: questions older than KEEP_DAYS are deleted (one indexed delete per question asked)."""
    cutoff = datetime.now(timezone.utc) - timedelta(days=KEEP_DAYS)
    db.execute(delete(ChatQuestion).where(ChatQuestion.created_at < cutoff))


def _sse(event: str, data: dict) -> str:
    return f"event: {event}\ndata: {json.dumps(data)}\n\n"


@router.post("/ask/stream")
@limiter.limit("20/minute")
def ask_stream(request: Request, body: AskIn, user: User = Depends(ask_edit), db: Session = Depends(get_db)):
    """The answer as server-sent events, so it appears as it is written: 'sources' (every source
    found, with the question's id for feedback), then 'delta' pieces of text, then 'done' (the
    sources the answer cites) or 'error'."""
    plan = _plan(db, user, body)
    log = ChatQuestion(user_id=user.id, question=body.question, matched=plan.answers)
    db.add(log)
    _forget_old(db)
    db.commit()
    qid, bind = log.id, db.get_bind()
    cards = _cards(plan.found, plan.private)
    history = [t.model_dump() for t in body.history]
    real = {case: ref for ref, case in plan.private.items()}

    def events() -> Iterator[str]:
        yield _sse("sources", {"id": qid, "sources": cards})
        if not plan.answers:
            yield _sse("delta", {"text": plan.no_answer()})
            yield _sse("done", {"id": qid, "cited": [], "matched": False})
            return
        parts: list[str] = []
        try:
            if plan.brief:  # the tool loop is not streamed: its answer arrives as one piece
                pieces: Iterable[str] = [_with_tools(body, history, plan, bind)]
            else:
                pieces = chat.stream(body.question, history, plan.sources, extra_system=plan.extra_system)
            for piece in pieces:
                parts.append(piece)
                yield _sse("delta", {"text": piece})
        except Exception as exc:  # noqa: BLE001 (the model failed, perhaps part-way: say so in the stream)
            instead = _built_in(plan, exc)
            if not instead or "".join(parts).strip():
                yield _sse("error", {"message": "The AI service stopped answering. Try again."})
                return
            parts = [instead]
            yield _sse("delta", {"text": instead})
        answer = "".join(parts)
        cited = [c["ref"] for c in cards if _names(c["ref"], answer)]
        with Session(bind=bind) as s:
            row = s.get(ChatQuestion, qid)
            if row is not None:
                row.cited = ",".join(real.get(ref, ref) for ref in cited)[:400]  # the log keeps real refs
                s.commit()
        yield _sse("done", {"id": qid, "cited": cited, "matched": True})

    return StreamingResponse(events(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


class FeedbackIn(BaseModel):
    id: int
    rating: Literal[-1, 0, 1]


@router.post("/feedback")
@limiter.limit("60/minute")
def feedback(request: Request, body: FeedbackIn, user: User = Depends(ask_edit), db: Session = Depends(get_db)) -> dict:
    """Helpful (1), not helpful (-1) or cleared (0), on one of your own questions."""
    row = db.get(ChatQuestion, body.id)
    if row is None or row.user_id != user.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Question not found")
    row.rating = body.rating
    db.commit()
    return ok({"id": row.id, "rating": row.rating})


@router.get("/insights")
@limiter.limit("30/minute")
def insights(request: Request, days: int = 30, user: User = Depends(ask_manage), db: Session = Depends(get_db)) -> dict:
    """For managers: how the chatbot is doing, which questions the knowledge base did not answer
    or answered badly (the articles to write next), and the articles it leans on. No names."""
    days = max(1, min(days, KEEP_DAYS))
    since = datetime.now(timezone.utc) - timedelta(days=days)
    rows = db.scalars(select(ChatQuestion).where(ChatQuestion.created_at >= since).order_by(ChatQuestion.id.desc())).all()
    gaps = [
        {"question": r.question, "asked_at": r.created_at.isoformat(), "reason": "no article" if not r.matched else "not helpful"}
        for r in rows if not r.matched or r.rating < 0
    ][:MAX_GAPS]
    counts = Counter(ref for r in rows for ref in r.cited.split(",") if ref)
    full = has(db, user, "tickets", Level.view)
    cited = select(KbArticle.number, KbArticle.title).where(KbArticle.number.in_(list(counts)))
    titles = dict(db.execute(cited if full else cited.where(KbArticle.staff_only.is_(False))).all()) if counts else {}
    if not full:  # no ticket numbers without Tickets access: articles only
        counts = Counter({ref: n for ref, n in counts.items() if ref in titles})
    return ok({
        "days": days,
        "questions": len(rows),
        "matched": sum(1 for r in rows if r.matched),
        "helpful": sum(1 for r in rows if r.rating > 0),
        "not_helpful": sum(1 for r in rows if r.rating < 0),
        "gaps": gaps,
        "top_sources": [{"ref": ref, "title": titles.get(ref, ""), "count": n} for ref, n in counts.most_common(TOP_CITED)],
    })
