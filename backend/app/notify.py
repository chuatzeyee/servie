import re

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.access import sees_task
from app.models import Notification, NotificationKind, Task, User

# Preceded by start/space/punct (no left boundary -> no mid-string false hits
# like admin@alex); a handle is letters/digits/._- but cannot end on . or -.
MENTION_RE = re.compile(r"(?:^|(?<=[\s(,]))@([A-Za-z][\w.-]*[A-Za-z0-9])")
MAX_MENTIONS = 10


def push(
    db: Session,
    user_id: int,
    kind: NotificationKind,
    text: str,
    task_id: int | None = None,
    actor_id: int | None = None,
) -> None:
    if actor_id == user_id:
        return  # don't notify people about their own actions
    db.add(
        Notification(
            user_id=user_id, kind=kind, text=text[:500], task_id=task_id, actor_id=actor_id
        )
    )


def notify_mentions(db: Session, body: str, task: Task, actor: User) -> None:
    """@alex or @Alex.Morgan style mentions -> notification for matching users who may see the task.

    Capped at MAX_MENTIONS distinct handles per comment to prevent inbox
    flooding via a comment stuffed with hundreds of @names.
    """
    handles = list({h.lower() for h in MENTION_RE.findall(body)})[:MAX_MENTIONS]
    if not handles:
        return
    handle_set = set(handles)
    users = db.scalars(select(User)).all()
    for u in users:
        first = u.full_name.split()[0].lower() if u.full_name else ""
        email_local = u.email.split("@")[0].lower()
        named = first in handle_set or email_local in handle_set
        if named and sees_task(db, u, task.id):
            push(
                db,
                u.id,
                NotificationKind.mention,
                f"{actor.full_name} mentioned you on: {task.title}",
                task_id=task.id,
                actor_id=actor.id,
            )


def notify_task_people(
    db: Session,
    task: Task,
    kind: NotificationKind,
    text: str,
    actor: User,
    include_owner: bool = True,
) -> None:
    seen = set()
    if include_owner:
        seen.add(task.owner_id)
        push(db, task.owner_id, kind, text, task_id=task.id, actor_id=actor.id)
    for c in task.collaborators:
        if c.user_id not in seen:
            seen.add(c.user_id)
            push(db, c.user_id, kind, text, task_id=task.id, actor_id=actor.id)
