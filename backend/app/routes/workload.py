from datetime import date, timedelta

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app import clock
from app.access import Level, require_access, task_visible_clause, visible_user_ids
from app.db import get_db
from app.envelope import ok
from app.models import Priority, Task, TaskStatus, User, UserStatus
from app.schemas import TaskBrief, UserOut, WorkloadCell

router = APIRouter(prefix="/api/workload", tags=["workload"])

workload_view = require_access("workload", Level.view)


@router.get("")
def workload(user: User = Depends(workload_view), db: Session = Depends(get_db)):
    """Per-person open work: who has too much open work.

    A task counts for its owner AND its collaborators.
    """
    today = clock.today()
    week_end = today + timedelta(days=7)

    visible_ids = visible_user_ids(db, user, "workload")

    people_stmt = select(User).where(User.status == UserStatus.active).order_by(User.full_name, User.id)
    if visible_ids is not None:
        people_stmt = people_stmt.where(User.id.in_(visible_ids))
    people = db.scalars(people_stmt).all()

    open_stmt = (
        select(Task)
        .where(Task.status != TaskStatus.done)
        .options(selectinload(Task.owner), selectinload(Task.collaborators))
        .order_by(Task.id)
    )
    clause = task_visible_clause(visible_ids)
    if clause is not None:
        open_stmt = open_stmt.where(clause)
    open_tasks = db.scalars(open_stmt).unique().all()

    by_user: dict[int, list[Task]] = {p.id: [] for p in people}
    for t in open_tasks:
        involved = {t.owner_id, *(c.user_id for c in t.collaborators)}
        for uid in involved:
            if uid in by_user:
                by_user[uid].append(t)

    cells = []
    for p in people:
        tasks = sorted(
            by_user[p.id],
            key=lambda t: (t.end_date is None, t.end_date or date.max),
        )
        cells.append(
            WorkloadCell(
                user=UserOut.model_validate(p),
                open_count=len(tasks),
                due_week=sum(1 for t in tasks if t.end_date and today <= t.end_date <= week_end),
                overdue=sum(1 for t in tasks if t.end_date and t.end_date < today),
                blocked=sum(1 for t in tasks if t.status == TaskStatus.blocked),
                urgent=sum(1 for t in tasks if t.priority == Priority.urgent),
                tasks=[TaskBrief.model_validate(t) for t in tasks[:20]],
            ).model_dump()
        )
    return ok(cells)
