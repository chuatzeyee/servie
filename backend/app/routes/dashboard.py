from datetime import timedelta

from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from app import clock
from app.access import Level, has, require_access, task_visible_clause, visible_user_ids
from app.db import get_db
from app.envelope import ok
from app.models import Asset, StorageLoan, Task, TaskCollaborator, TaskStatus, User
from app.schemas import TaskBrief

router = APIRouter(prefix="/api/dashboard", tags=["dashboard"])

home_view = require_access("home", Level.view)


def _brief(tasks: list[Task]) -> list[dict]:
    return [TaskBrief.model_validate(t).model_dump() for t in tasks]


def _task_sections(db: Session, user: User) -> dict:
    """Home's task lists and status counts, under the viewer's `tasks` scope (Home
    inherits it rather than carrying its own); all empty without `tasks: view`."""
    if not has(db, user, "tasks", Level.view):
        return {
            "my_tasks": [],
            "overdue": [],
            "blocked": [],
            "needs_support": [],
            "upcoming_approvals": [],
            "status_counts": {},
        }
    today = clock.today()
    horizon = today + timedelta(days=14)
    clause = task_visible_clause(visible_user_ids(db, user, "tasks"))

    base = select(Task).options(selectinload(Task.owner)).where(Task.status != TaskStatus.done)
    if clause is not None:
        base = base.where(clause)

    my_ids = select(TaskCollaborator.task_id).where(TaskCollaborator.user_id == user.id)
    mine = db.scalars(
        base.where((Task.owner_id == user.id) | Task.id.in_(my_ids)).order_by(
            Task.end_date.asc().nulls_last(), Task.id
        )
    ).unique().all()

    overdue = db.scalars(
        base.where(Task.end_date.is_not(None), Task.end_date < today).order_by(
            Task.end_date, Task.id
        )
    ).unique().all()
    blocked = db.scalars(base.where(Task.status == TaskStatus.blocked).order_by(Task.id)).unique().all()
    needs_support = db.scalars(base.where(Task.support_needed != "").order_by(Task.id)).unique().all()
    approvals = db.scalars(
        base.where(Task.approval_due.is_not(None), Task.approval_due <= horizon).order_by(
            Task.approval_due, Task.id
        )
    ).unique().all()

    status_stmt = select(Task.status, func.count(Task.id)).group_by(Task.status)
    if clause is not None:
        status_stmt = status_stmt.where(clause)
    status_counts = dict(db.execute(status_stmt).all())
    return {
        "my_tasks": _brief(mine),
        "overdue": _brief(overdue),
        "blocked": _brief(blocked),
        "needs_support": _brief(needs_support),
        "upcoming_approvals": _brief(approvals),
        "status_counts": {s.value: c for s, c in status_counts.items()},
    }


def _inventory_counts(db: Session, user: User) -> dict:
    """Open storage device loans and the asset count; zero without `inventory: view`."""
    if not has(db, user, "inventory", Level.view):
        return {"open_storage_loans": 0, "asset_count": 0}
    open_loans = db.scalar(
        select(func.count(StorageLoan.id)).where(StorageLoan.returned_at.is_(None))
    )
    asset_count = db.scalar(select(func.count(Asset.id)))
    return {"open_storage_loans": open_loans or 0, "asset_count": asset_count or 0}


@router.get("")
def dashboard(user: User = Depends(home_view), db: Session = Depends(get_db)):
    return ok({**_task_sections(db, user), **_inventory_counts(db, user)})
