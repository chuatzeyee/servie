import logging
from collections.abc import Iterable
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app import clock
from app.access import Level, _modules_off, own_grants, require_access, require_module_on
from app.ai.openai_api import reason
from app.ai.provider import LocalProvider, get_provider
from app.audit import log_action
from app.db import get_db
from app.envelope import ok
from app.models import (
    ActionItem,
    Huddle,
    HuddleItem,
    HuddleMinutes,
    HuddleStatus,
    ItemSource,
    Task,
    TaskStatus,
    User,
)
from app.routes.reference import _drop_unlisted
from app.schemas import (
    ActionItemIn,
    ActionItemOut,
    HuddleIn,
    HuddleItemIn,
    HuddleItemOut,
    HuddleOut,
    MinutesIn,
    MinutesOut,
    ReorderIn,
)

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/huddles", tags=["huddles"])

huddles_view = require_access("huddles", Level.view)
huddles_manage = require_access("huddles", Level.manage)

HIDDEN_TASK = "A task you do not have access to"

_HUDDLE_LOAD = (
    selectinload(Huddle.items).selectinload(HuddleItem.task).selectinload(Task.owner),
)


def _get_huddle(db: Session, huddle_id: int) -> Huddle:
    huddle = db.scalar(
        select(Huddle)
        .where(Huddle.id == huddle_id)
        .options(*_HUDDLE_LOAD)
        .execution_options(populate_existing=True)
    )
    if huddle is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Huddle not found")
    return huddle


def _tasks_hidden(db: Session, viewer: User) -> bool:
    return own_grants(db, viewer)["tasks"].level < Level.view


def _serialize(db: Session, huddles: Iterable[Huddle], viewer: User) -> list[dict]:
    """Without the tasks themselves while Tasks is switched off. Somebody whose own access hides
    Tasks also gets no title or notes of an item made from one, since those are often copied from it.
    The `tasks` scope does not apply: an agenda is a screen the whole team shares."""
    out = [HuddleOut.model_validate(h).model_dump() for h in huddles]
    off, hidden = "tasks" in _modules_off(db), _tasks_hidden(db, viewer)
    if not off and not hidden:
        return out

    def shown(item: dict) -> dict:
        if hidden and item["task_id"]:
            return {**item, "task_id": None, "task": None, "title": HIDDEN_TASK, "notes": ""}
        return {**item, "task": None}

    return [{**h, "items": [shown(item) for item in h["items"]]} for h in out]


def _huddle_out(db: Session, huddle_id: int, viewer: User) -> dict:
    return _serialize(db, [_get_huddle(db, huddle_id)], viewer)[0]


def auto_pick_tasks(db: Session, horizon_days: int = 14) -> list[Task]:
    """Heuristic agenda picker: flagged, overdue, blocked, approval-approaching."""
    today = clock.today()
    stmt = (
        select(Task)
        .where(Task.status != TaskStatus.done)
        .where(
            Task.raise_at_huddle.is_(True)
            | (Task.status == TaskStatus.blocked)
            | ((Task.end_date.is_not(None)) & (Task.end_date < today))
            | (
                (Task.approval_due.is_not(None))
                & (Task.approval_due <= today + timedelta(days=horizon_days))
            )
        )
        .options(selectinload(Task.owner))
        .order_by(Task.approval_due.asc().nulls_last(), Task.end_date.asc().nulls_last(), Task.id)
    )
    return list(db.scalars(stmt).unique().all())


@router.get("")
def list_huddles(user: User = Depends(huddles_view), db: Session = Depends(get_db)):
    rows = db.scalars(
        select(Huddle).options(*_HUDDLE_LOAD).order_by(Huddle.created_at.desc())
    ).unique().all()
    return ok(_serialize(db, rows, user))


@router.post("", status_code=status.HTTP_201_CREATED)
def create_huddle(
    body: HuddleIn, user: User = Depends(huddles_manage), db: Session = Depends(get_db)
):
    huddle = Huddle(title=body.title, scheduled_for=body.scheduled_for, created_by_id=user.id)
    db.add(huddle)
    db.flush()
    log_action(db, user.id, "create_huddle", "huddle", huddle.id)
    db.commit()
    return ok(_huddle_out(db, huddle.id, user))


@router.get("/{huddle_id}")
def get_huddle(
    huddle_id: int, user: User = Depends(huddles_view), db: Session = Depends(get_db)
):
    return ok(_huddle_out(db, huddle_id, user))


@router.post("/{huddle_id}/items", status_code=status.HTTP_201_CREATED)
def add_item(
    huddle_id: int,
    body: HuddleItemIn,
    user: User = Depends(huddles_manage),
    db: Session = Depends(get_db),
):
    huddle = _get_huddle(db, huddle_id)
    title = body.title
    if body.task_id is not None:
        require_module_on(db, "tasks")
        task = db.get(Task, body.task_id)
        if task is None or _tasks_hidden(db, user):
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Task not found")
        title = title or task.title
    if not title:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Item needs a title or a task")
    item = HuddleItem(
        huddle_id=huddle.id,
        position=len(huddle.items),
        source=body.source,
        task_id=body.task_id,
        title=title,
        notes=body.notes,
    )
    db.add(item)
    db.commit()
    return ok(_huddle_out(db, huddle.id, user))


@router.post("/{huddle_id}/agenda/auto")
def auto_agenda(
    huddle_id: int,
    user: User = Depends(huddles_manage),
    db: Session = Depends(get_db),
):
    require_module_on(db, "tasks")
    huddle = _get_huddle(db, huddle_id)
    existing_task_ids = {i.task_id for i in huddle.items if i.task_id}
    picked = [t for t in auto_pick_tasks(db) if t.id not in existing_task_ids]
    next_pos = len(huddle.items)
    for offset, task in enumerate(picked):
        reasons = []
        if task.raise_at_huddle:
            reasons.append("flagged for huddle")
        if task.status == TaskStatus.blocked:
            reasons.append("blocked")
        if task.end_date and task.end_date < clock.today():
            reasons.append(f"overdue since {task.end_date.isoformat()}")
        if task.approval_due:
            reasons.append(f"approval due {task.approval_due.isoformat()}")
        db.add(
            HuddleItem(
                huddle_id=huddle.id,
                position=next_pos + offset,
                source=ItemSource.auto,
                task_id=task.id,
                title=task.title,
                notes="; ".join(reasons),
            )
        )
    db.commit()
    return ok(_huddle_out(db, huddle.id, user))


@router.post("/{huddle_id}/items/reorder")
def reorder_items(
    huddle_id: int,
    body: ReorderIn,
    user: User = Depends(huddles_manage),
    db: Session = Depends(get_db),
):
    huddle = _get_huddle(db, huddle_id)
    by_id = {i.id: i for i in huddle.items}
    if set(body.item_ids) != set(by_id.keys()):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "item_ids must match huddle items")
    for pos, item_id in enumerate(body.item_ids):
        by_id[item_id].position = pos
    db.commit()
    return ok(_huddle_out(db, huddle.id, user))


@router.delete("/{huddle_id}/items/{item_id}")
def remove_item(
    huddle_id: int,
    item_id: int,
    user: User = Depends(huddles_manage),
    db: Session = Depends(get_db),
):
    huddle = _get_huddle(db, huddle_id)
    item = next((i for i in huddle.items if i.id == item_id), None)
    if item is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Item not found")
    db.delete(item)
    db.commit()
    return ok(_huddle_out(db, huddle.id, user))


@router.post("/{huddle_id}/status")
def set_huddle_status(
    huddle_id: int,
    new_status: HuddleStatus,
    user: User = Depends(huddles_manage),
    db: Session = Depends(get_db),
):
    huddle = _get_huddle(db, huddle_id)
    huddle.status = new_status
    log_action(db, user.id, "huddle_status", "huddle", huddle.id, {"status": new_status.value})
    db.commit()
    return ok(_huddle_out(db, huddle.id, user))


@router.post("/{huddle_id}/minutes", status_code=status.HTTP_201_CREATED)
def create_minutes(
    huddle_id: int,
    body: MinutesIn,
    user: User = Depends(huddles_manage),
    db: Session = Depends(get_db),
):
    huddle = _get_huddle(db, huddle_id)
    provider = get_provider()
    try:
        cleaned = provider.clean_minutes(body.raw_transcript, context=huddle.title)
        actions = provider.extract_action_items(body.raw_transcript)
    except Exception as exc:  # the AI did not answer: the built-in version writes both, so no notes are lost
        logger.warning("AI minutes failed (%s: %s); using the built-in version", provider.name, reason(exc))
        provider = LocalProvider()
        cleaned = provider.clean_minutes(body.raw_transcript, context=huddle.title)
        actions = provider.extract_action_items(body.raw_transcript)
    minutes = HuddleMinutes(
        huddle_id=huddle.id,
        raw_transcript=body.raw_transcript,
        cleaned_minutes=cleaned,
        model_used=provider.name,
    )
    db.add(minutes)
    for text in actions:
        db.add(ActionItem(huddle_id=huddle.id, text=text))
    db.flush()
    log_action(db, user.id, "create_minutes", "huddle", huddle.id)
    db.commit()
    db.refresh(minutes)
    return ok(MinutesOut.model_validate(minutes).model_dump())


@router.get("/{huddle_id}/minutes")
def list_minutes(
    huddle_id: int, user: User = Depends(huddles_view), db: Session = Depends(get_db)
):
    _get_huddle(db, huddle_id)
    rows = db.scalars(
        select(HuddleMinutes)
        .where(HuddleMinutes.huddle_id == huddle_id)
        .order_by(HuddleMinutes.created_at.desc())
    ).all()
    return ok([MinutesOut.model_validate(m).model_dump() for m in rows])


@router.get("/{huddle_id}/action-items")
def list_action_items(
    huddle_id: int, user: User = Depends(huddles_view), db: Session = Depends(get_db)
):
    _get_huddle(db, huddle_id)
    rows = db.scalars(
        select(ActionItem)
        .where(ActionItem.huddle_id == huddle_id)
        .options(selectinload(ActionItem.assignee))
        .order_by(ActionItem.id)
    ).all()
    return ok([ActionItemOut.model_validate(a).model_dump() for a in rows])


@router.post("/{huddle_id}/action-items", status_code=status.HTTP_201_CREATED)
def add_action_item(
    huddle_id: int,
    body: ActionItemIn,
    user: User = Depends(huddles_manage),
    db: Session = Depends(get_db),
):
    _get_huddle(db, huddle_id)
    item = ActionItem(huddle_id=huddle_id, text=body.text, assignee_id=body.assignee_id)
    db.add(item)
    db.commit()
    db.refresh(item)
    return ok(ActionItemOut.model_validate(item).model_dump())


@router.post("/action-items/{item_id}/to-task", status_code=status.HTTP_201_CREATED)
def action_item_to_task(
    item_id: int,
    user: User = Depends(huddles_manage),
    db: Session = Depends(get_db),
):
    require_module_on(db, "tasks")
    item = db.get(ActionItem, item_id)
    if item is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Action item not found")
    if item.converted_task_id is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, "Already converted to a task")
    task = Task(
        title=item.text[:300],
        category="other",
        owner_id=item.assignee_id or user.id,
        raise_at_huddle=False,
    )
    db.add(task)
    db.flush()
    _drop_unlisted(db, task)
    item.converted_task_id = task.id
    log_action(db, user.id, "action_to_task", "task", task.id, {"action_item": item.id})
    db.commit()
    return ok({"task_id": task.id})
