from fastapi import APIRouter, Depends
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session, selectinload

from app.access import Level, require_access
from app.db import get_db
from app.deps import get_current_user
from app.envelope import ok
from app.models import Notification, User, utcnow
from app.schemas import NotificationOut
from app.automations import sweep

router = APIRouter(prefix="/api/notifications", tags=["notifications"])

tasks_manage = require_access("tasks", Level.manage)


@router.get("")
def list_notifications(
    unread_only: bool = False,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    stmt = (
        select(Notification)
        .where(Notification.user_id == user.id)
        .options(selectinload(Notification.actor))
        .order_by(Notification.created_at.desc())
        .limit(50)
    )
    if unread_only:
        stmt = stmt.where(Notification.read_at.is_(None))
    rows = db.scalars(stmt).all()
    unread = db.scalar(
        select(func.count(Notification.id)).where(
            Notification.user_id == user.id, Notification.read_at.is_(None)
        )
    )
    return ok(
        {
            "items": [NotificationOut.model_validate(n).model_dump() for n in rows],
            "unread": unread or 0,
        }
    )


@router.post("/read-all")
def mark_all_read(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    db.execute(
        update(Notification)
        .where(Notification.user_id == user.id, Notification.read_at.is_(None))
        .values(read_at=utcnow())
    )
    db.commit()
    return ok()


@router.post("/{notification_id}/read")
def mark_read(
    notification_id: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    db.execute(
        update(Notification)
        .where(Notification.id == notification_id, Notification.user_id == user.id)
        .values(read_at=utcnow())
    )
    db.commit()
    return ok()


@router.post("/sweep")
def run_sweep(user: User = Depends(tasks_manage), db: Session = Depends(get_db)):
    """Run automation rules now (also invoked on dashboard loads, at most hourly)."""
    return ok(sweep(db))
