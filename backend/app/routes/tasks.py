from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app import clock
from app.access import Level, has, require_access, task_visible_clause, visible_user_ids
from app.audit import log_action
from app.automations import spawn_next_occurrence
from app.db import get_db
from app.envelope import ok
from app.models import (
    AuditLog,
    NotificationKind,
    Task,
    TaskCategory,
    TaskChecklistItem,
    TaskCollaborator,
    TaskComment,
    TaskDependency,
    TaskMilestone,
    TaskStatus,
    TaskTag,
    User,
)
from app.notify import notify_mentions, notify_task_people, push
from app.routes.reference import _check_listed, _drop_unlisted
from app.schemas import (
    ActivityOut,
    ChecklistItemIn,
    CommentIn,
    CommentOut,
    DependencyIn,
    DependencyOut,
    DependentOut,
    MilestoneIn,
    StatusIn,
    TaskBrief,
    TaskIn,
    TaskOut,
    TaskPatch,
    UserOut,
)

router = APIRouter(prefix="/api/tasks", tags=["tasks"])

tasks_view = require_access("tasks", Level.view)
tasks_edit = require_access("tasks", Level.edit)

_TASK_LOAD = (
    selectinload(Task.owner),
    selectinload(Task.collaborators).selectinload(TaskCollaborator.user),
    selectinload(Task.tags),
    selectinload(Task.checklist),
    selectinload(Task.milestones),
    selectinload(Task.comments).selectinload(TaskComment.author),
)


def _get_task(db: Session, task_id: int, user: User) -> Task:
    """Fetch a task filtered to `user`'s `tasks` scope: invisible (and
    missing) tasks both 404, identically, so a caller can't tell them apart.
    """
    stmt = select(Task).where(Task.id == task_id).options(*_TASK_LOAD)
    clause = task_visible_clause(visible_user_ids(db, user, "tasks"))
    if clause is not None:
        stmt = stmt.where(clause)
    task = db.scalar(stmt.execution_options(populate_existing=True))
    if task is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Task not found")
    return task


def _load_task(db: Session, task_id: int) -> Task:
    """Fetch a task with no visibility filter. Only for the single response
    row right after a write the caller just performed on a task they already
    passed `_get_task` for — it must reflect the write even if the write
    itself took the task outside the caller's scope (e.g. a collaborator
    removing themselves)."""
    task = db.scalar(
        select(Task)
        .where(Task.id == task_id)
        .options(*_TASK_LOAD)
        .execution_options(populate_existing=True)
    )
    if task is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Task not found")
    return task


def _can_edit(db: Session, task: Task, user: User) -> bool:
    """Owner or collaborator, or anyone who manages tasks. `task` is always
    already visibility-filtered by `_get_task` before this runs."""
    if task.owner_id == user.id:
        return True
    if any(c.user_id == user.id for c in task.collaborators):
        return True
    return has(db, user, "tasks", Level.manage)


def _require_edit(db: Session, task: Task, user: User) -> None:
    if not _can_edit(db, task, user):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "You can't edit this task. Ask its owner to share it with you")


def _serialize(task: Task, db: Session) -> dict:
    return TaskOut.model_validate(task).model_dump()


def _set_collaborators(db: Session, task: Task, ids: list[int]) -> None:
    valid_ids = set(db.scalars(select(User.id).where(User.id.in_(set(ids)))).all())
    wanted = {uid for uid in valid_ids if uid != task.owner_id}
    current = {c.user_id: c for c in task.collaborators}
    for uid, row in current.items():
        if uid not in wanted:
            task.collaborators.remove(row)
    for uid in wanted - current.keys():
        task.collaborators.append(TaskCollaborator(user_id=uid))


def _set_tags(task: Task, tags: list[str]) -> None:
    wanted = {t.strip().lower() for t in tags if t.strip()}
    current = {t.tag: t for t in task.tags}
    for tag, row in current.items():
        if tag not in wanted:
            task.tags.remove(row)
    for tag in wanted - current.keys():
        task.tags.append(TaskTag(tag=tag))


def _apply_status_change(
    db: Session, task: Task, previous: TaskStatus, new: TaskStatus, user: User
) -> None:
    """Shared side effects for any status transition (both /status and PATCH):
    audit, notify participants, and spawn the next recurring occurrence."""
    if previous == new:
        return
    log_action(db, user.id, "task_status", "task", task.id, {"status": new.value})
    notify_task_people(
        db,
        task,
        NotificationKind.status_change,
        f"{user.full_name} moved '{task.title}' to {new.value.replace('_', ' ')}",
        actor=user,
    )
    if new == TaskStatus.done and previous != TaskStatus.done:
        spawn_next_occurrence(db, task)


@router.post("", status_code=status.HTTP_201_CREATED)
def create_task(body: TaskIn, user: User = Depends(tasks_edit), db: Session = Depends(get_db)):
    task = Task(
        title=body.title.strip(),
        description=body.description,
        category="other" if body.category is None else body.category,
        status=body.status,
        priority=body.priority,
        start_date=body.start_date,
        end_date=body.end_date,
        owner_id=user.id,
        approval_needed=body.approval_needed,
        approval_due=body.approval_due,
        blocked_on=body.blocked_on,
        support_needed=body.support_needed,
        accesses_needed=body.accesses_needed,
        external_stakeholders=body.external_stakeholders,
        raise_at_huddle=body.raise_at_huddle,
        recurring=body.recurring,
    )
    _set_collaborators(db, task, body.collaborator_ids)
    _set_tags(task, body.tags)
    task.checklist = [
        TaskChecklistItem(text=c.text, done=c.done, position=i)
        for i, c in enumerate(body.checklist)
    ]
    task.milestones = [
        TaskMilestone(label=m.label, due_date=m.due_date, done=m.done) for m in body.milestones
    ]
    db.add(task)
    db.flush()
    if body.category is None:
        _drop_unlisted(db, task)
    elif body.category:
        _check_listed(db, TaskCategory.key, body.category, "category")
    log_action(db, user.id, "create_task", "task", task.id)
    # Anchor the status clock at creation so automations (e.g. stale-blocked)
    # have a real timestamp even for tasks created directly in a non-backlog state.
    if task.status != TaskStatus.backlog:
        log_action(db, user.id, "task_status", "task", task.id, {"status": task.status.value})
    for c in task.collaborators:
        push(
            db,
            c.user_id,
            NotificationKind.assigned,
            f"{user.full_name} added you to: {task.title}",
            task_id=task.id,
            actor_id=user.id,
        )
    db.commit()
    return ok(_serialize(_load_task(db, task.id), db))


@router.get("")
def list_tasks(
    owner_id: int | None = None,
    involving: int | None = None,
    category: str | None = None,
    status_: TaskStatus | None = None,
    tag: str | None = None,
    overdue: bool = False,
    huddle_flag: bool = False,
    q: str | None = None,
    user: User = Depends(tasks_view),
    db: Session = Depends(get_db),
):
    stmt = select(Task).options(*_TASK_LOAD).order_by(Task.updated_at.desc())
    clause = task_visible_clause(visible_user_ids(db, user, "tasks"))
    if clause is not None:
        stmt = stmt.where(clause)
    if owner_id is not None:
        stmt = stmt.where(Task.owner_id == owner_id)
    if involving is not None:
        stmt = stmt.where(
            (Task.owner_id == involving)
            | Task.id.in_(
                select(TaskCollaborator.task_id).where(TaskCollaborator.user_id == involving)
            )
        )
    if category is not None:
        stmt = stmt.where(Task.category == category)
    if status_ is not None:
        stmt = stmt.where(Task.status == status_)
    if tag:
        stmt = stmt.where(Task.id.in_(select(TaskTag.task_id).where(TaskTag.tag == tag.lower())))
    if overdue:
        stmt = stmt.where(Task.end_date < clock.today(), Task.status != TaskStatus.done)
    if huddle_flag:
        stmt = stmt.where(Task.raise_at_huddle.is_(True))
    if q:
        stmt = stmt.where(Task.title.ilike(f"%{q}%"))
    tasks = db.scalars(stmt).unique().all()
    return ok([_serialize(t, db) for t in tasks])


@router.get("/tags")
def list_tags(user: User = Depends(tasks_view), db: Session = Depends(get_db)):
    stmt = select(TaskTag.tag).distinct().order_by(TaskTag.tag)
    clause = task_visible_clause(visible_user_ids(db, user, "tasks"))
    if clause is not None:
        stmt = stmt.where(TaskTag.task_id.in_(select(Task.id).where(clause)))
    tags = db.scalars(stmt).all()
    return ok(list(tags))


@router.get("/{task_id}")
def get_task(task_id: int, user: User = Depends(tasks_view), db: Session = Depends(get_db)):
    return ok(_serialize(_get_task(db, task_id, user), db))


@router.patch("/{task_id}")
def update_task(
    task_id: int,
    body: TaskPatch,
    user: User = Depends(tasks_edit),
    db: Session = Depends(get_db),
):
    task = _get_task(db, task_id, user)
    _require_edit(db, task, user)
    changes = body.model_dump(exclude_unset=True)
    collaborator_ids = changes.pop("collaborator_ids", None)
    tags = changes.pop("tags", None)
    previous_status = task.status
    previous_category = task.category
    new_status = changes.get("status")
    # These columns are genuinely nullable; every other field rejects explicit null.
    nullable = {"start_date", "end_date", "approval_due"}
    for field, value in changes.items():
        if value is None and field not in nullable:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"{field} cannot be null")
        setattr(task, field, value)
    if task.category and task.category != previous_category:
        db.flush()
        _check_listed(db, TaskCategory.key, task.category, "category")
    if collaborator_ids is not None:
        _set_collaborators(db, task, collaborator_ids)
    if tags is not None:
        _set_tags(task, tags)
    log_action(db, user.id, "update_task", "task", task.id, {"fields": sorted(changes.keys())})
    # A status change via generic PATCH must fire the same side effects as /status.
    if new_status is not None:
        _apply_status_change(db, task, previous_status, new_status, user)
    db.commit()
    return ok(_serialize(_load_task(db, task.id), db))


@router.patch("/{task_id}/status")
def set_status(
    task_id: int,
    body: StatusIn,
    user: User = Depends(tasks_edit),
    db: Session = Depends(get_db),
):
    task = _get_task(db, task_id, user)
    _require_edit(db, task, user)
    previous = task.status
    task.status = body.status
    _apply_status_change(db, task, previous, body.status, user)
    db.commit()
    return ok(_serialize(_load_task(db, task.id), db))


@router.delete("/{task_id}")
def delete_task(
    task_id: int, user: User = Depends(tasks_edit), db: Session = Depends(get_db)
):
    task = _get_task(db, task_id, user)
    if task.owner_id != user.id and not has(db, user, "tasks", Level.manage):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only the owner or a manager can delete this task")
    log_action(db, user.id, "delete_task", "task", task.id, {"title": task.title})
    db.delete(task)
    db.commit()
    return ok()


@router.post("/{task_id}/comments", status_code=status.HTTP_201_CREATED)
def add_comment(
    task_id: int,
    body: CommentIn,
    user: User = Depends(tasks_edit),
    db: Session = Depends(get_db),
):
    task = _get_task(db, task_id, user)
    _require_edit(db, task, user)
    comment = TaskComment(task_id=task.id, author_id=user.id, body=body.body)
    db.add(comment)
    notify_task_people(
        db,
        task,
        NotificationKind.comment,
        f"{user.full_name} commented on: {task.title}",
        actor=user,
    )
    notify_mentions(db, body.body, task, user)
    db.commit()
    db.refresh(comment)
    return ok(CommentOut.model_validate(comment).model_dump())


@router.put("/{task_id}/checklist")
def replace_checklist(
    task_id: int,
    items: list[ChecklistItemIn],
    user: User = Depends(tasks_edit),
    db: Session = Depends(get_db),
):
    task = _get_task(db, task_id, user)
    _require_edit(db, task, user)
    task.checklist = [
        TaskChecklistItem(text=c.text, done=c.done, position=i) for i, c in enumerate(items)
    ]
    db.commit()
    return ok(_serialize(_load_task(db, task.id), db))


@router.put("/{task_id}/milestones")
def replace_milestones(
    task_id: int,
    items: list[MilestoneIn],
    user: User = Depends(tasks_edit),
    db: Session = Depends(get_db),
):
    task = _get_task(db, task_id, user)
    _require_edit(db, task, user)
    task.milestones = [
        TaskMilestone(label=m.label, due_date=m.due_date, done=m.done) for m in items
    ]
    db.commit()
    return ok(_serialize(_load_task(db, task.id), db))


# ---------- dependencies ----------


def _would_cycle(db: Session, task_id: int, depends_on_id: int) -> bool:
    """DFS from depends_on_id following its dependencies; cycle if we reach task_id."""
    seen = set()
    stack = [depends_on_id]
    while stack:
        current = stack.pop()
        if current == task_id:
            return True
        if current in seen:
            continue
        seen.add(current)
        stack.extend(
            db.scalars(
                select(TaskDependency.depends_on_id).where(TaskDependency.task_id == current)
            ).all()
        )
    return False


@router.get("/{task_id}/dependencies")
def list_dependencies(
    task_id: int, user: User = Depends(tasks_view), db: Session = Depends(get_db)
):
    _get_task(db, task_id, user)
    deps = db.scalars(
        select(TaskDependency).where(TaskDependency.task_id == task_id).order_by(TaskDependency.id)
    ).all()
    dependents = db.scalars(
        select(TaskDependency).where(TaskDependency.depends_on_id == task_id).order_by(TaskDependency.id)
    ).all()
    # Linked tasks must themselves be visible to `user`: an invisible task
    # dropped here, not just 404'd on its own route.
    dep_tasks_stmt = select(Task).where(
        Task.id.in_([d.depends_on_id for d in deps] + [d.task_id for d in dependents])
    ).options(selectinload(Task.owner))
    clause = task_visible_clause(visible_user_ids(db, user, "tasks"))
    if clause is not None:
        dep_tasks_stmt = dep_tasks_stmt.where(clause)
    dep_tasks = {t.id: t for t in db.scalars(dep_tasks_stmt).all()}
    return ok(
        {
            "blocked_by": [
                DependencyOut(
                    id=d.id, depends_on=TaskBrief.model_validate(dep_tasks[d.depends_on_id])
                ).model_dump()
                for d in deps
                if d.depends_on_id in dep_tasks
            ],
            "blocks": [
                DependentOut(
                    id=d.id, task=TaskBrief.model_validate(dep_tasks[d.task_id])
                ).model_dump()
                for d in dependents
                if d.task_id in dep_tasks
            ],
        }
    )


@router.post("/{task_id}/dependencies", status_code=status.HTTP_201_CREATED)
def add_dependency(
    task_id: int,
    body: DependencyIn,
    user: User = Depends(tasks_edit),
    db: Session = Depends(get_db),
):
    task = _get_task(db, task_id, user)
    _require_edit(db, task, user)
    if body.depends_on_id == task_id:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "A task cannot depend on itself")
    # Same visibility check as any other task lookup: missing and invisible
    # must 404 identically, so this can't be used to probe for hidden tasks.
    dep_exists_stmt = select(Task.id).where(Task.id == body.depends_on_id)
    clause = task_visible_clause(visible_user_ids(db, user, "tasks"))
    if clause is not None:
        dep_exists_stmt = dep_exists_stmt.where(clause)
    if db.scalar(dep_exists_stmt) is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Dependency task not found")
    existing = db.scalar(
        select(TaskDependency).where(
            TaskDependency.task_id == task_id,
            TaskDependency.depends_on_id == body.depends_on_id,
        )
    )
    if existing:
        raise HTTPException(status.HTTP_409_CONFLICT, "This task already depends on that one")
    if _would_cycle(db, task_id, body.depends_on_id):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "That would make the tasks wait for each other. Choose another task")
    db.add(TaskDependency(task_id=task_id, depends_on_id=body.depends_on_id))
    log_action(db, user.id, "add_dependency", "task", task_id, {"on": body.depends_on_id})
    db.commit()
    return ok()


@router.delete("/{task_id}/dependencies/{dependency_id}")
def remove_dependency(
    task_id: int,
    dependency_id: int,
    user: User = Depends(tasks_edit),
    db: Session = Depends(get_db),
):
    task = _get_task(db, task_id, user)
    _require_edit(db, task, user)
    dep = db.get(TaskDependency, dependency_id)
    if dep is None or dep.task_id != task_id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Dependency not found")
    db.delete(dep)
    log_action(db, user.id, "remove_dependency", "task", task_id, {"on": dep.depends_on_id})
    db.commit()
    return ok()


# ---------- activity ----------


@router.get("/{task_id}/activity")
def task_activity(
    task_id: int, user: User = Depends(tasks_view), db: Session = Depends(get_db)
):
    _get_task(db, task_id, user)
    rows = db.scalars(
        select(AuditLog)
        .where(AuditLog.entity_type == "task", AuditLog.entity_id == task_id)
        .options(selectinload(AuditLog.actor))
        .order_by(AuditLog.at.desc())
        .limit(50)
    ).all()
    return ok(
        [
            ActivityOut(
                id=r.id,
                action=r.action,
                actor=UserOut.model_validate(r.actor) if r.actor else None,
                detail=r.detail,
                at=r.at,
            ).model_dump()
            for r in rows
        ]
    )
