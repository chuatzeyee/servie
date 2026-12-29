"""Built-in automation rules. Run via the sweep endpoint or on relevant writes.

Rules (fixed, no rule-builder at this team size):
  R1 recurring: when a recurring task is marked done, clone it with shifted dates.
  R2 stale-blocked: blocked with no update for >7 days -> flag for huddle + notify owner.
  R3 approval-soon: approval_due within 3 days -> notify owner (once per day).
  R4 overdue keys: post a webhook event per overdue key issue (once per day).
  Ticket digest: once per ISO week (from Monday 00:00 local time) remind every
     active user with tickets: manage that last week's ticket digest is ready to review
     and send.
"""

from datetime import date, datetime, timedelta, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app import clock
from app.access import Level, has
from app.audit import log_action
from app.models import (
    AuditLog,
    KeyIssue,
    Notification,
    NotificationKind,
    Recurrence,
    Task,
    TaskChecklistItem,
    TaskCollaborator,
    TaskMilestone,
    TaskStatus,
    TaskTag,
    User,
    UserStatus,
    utcnow,
)
from app.notify import push
from app.routes.reference import _drop_unlisted
from app.ticket_store import accounted_through, dataset_bounds
from app.webhook import post_event

RECURRENCE_MONTHS = {Recurrence.monthly: 1, Recurrence.quarterly: 3}


def _add_months(d: date, months: int) -> date:
    """Calendar month shift, clamped to the last valid day (Jan 31 -> Feb 28)."""
    m = d.month - 1 + months
    year = d.year + m // 12
    month = m % 12 + 1
    # last day of the target month
    if month == 12:
        last = 31
    else:
        last = (date(year, month + 1, 1) - timedelta(days=1)).day
    return date(year, month, min(d.day, last))


def _shift(d: date | None, task: Task) -> date | None:
    if d is None:
        return None
    if task.recurring == Recurrence.weekly:
        return d + timedelta(days=7)
    months = RECURRENCE_MONTHS.get(task.recurring)
    return _add_months(d, months) if months else None


def _already_spawned(db: Session, task: Task) -> bool:
    """R1 dedup: has a recurring_spawn already been logged for this parent?"""
    import json

    logs = db.scalars(
        select(AuditLog).where(
            AuditLog.action == "recurring_spawn", AuditLog.entity_type == "task"
        )
    ).all()
    for log in logs:
        try:
            if json.loads(log.detail or "{}").get("from") == task.id:
                return True
        except (ValueError, TypeError):
            continue
    return False


def spawn_next_occurrence(db: Session, task: Task) -> Task | None:
    """R1: called when a recurring task transitions to done."""
    if task.recurring == Recurrence.none:
        return None
    if _already_spawned(db, task):
        return None  # reopen+redone must not spawn a duplicate occurrence
    nxt = Task(
        title=task.title,
        description=task.description,
        category=task.category,
        status=TaskStatus.backlog,
        priority=task.priority,
        start_date=_shift(task.start_date, task) or clock.today(),
        end_date=_shift(task.end_date, task),
        owner_id=task.owner_id,
        approval_needed=task.approval_needed,
        approval_due=_shift(task.approval_due, task),
        support_needed=task.support_needed,
        accesses_needed=task.accesses_needed,
        external_stakeholders=task.external_stakeholders,
        recurring=task.recurring,
    )
    # carry the plan forward: collaborators, tags, and a fresh (unchecked) checklist
    nxt.collaborators = [TaskCollaborator(user_id=c.user_id) for c in task.collaborators]
    nxt.tags = [TaskTag(tag=t.tag) for t in task.tags]
    nxt.checklist = [
        TaskChecklistItem(text=c.text, done=False, position=c.position) for c in task.checklist
    ]
    nxt.milestones = [
        TaskMilestone(label=m.label, due_date=_shift(m.due_date, task), done=False)
        for m in task.milestones
    ]
    db.add(nxt)
    db.flush()
    _drop_unlisted(db, nxt)
    log_action(db, None, "recurring_spawn", "task", nxt.id, {"from": task.id})
    push(
        db,
        task.owner_id,
        NotificationKind.status_change,
        f"Recurring task scheduled again: {task.title}",
        task_id=nxt.id,
    )
    return nxt


def _last_blocked_at(db: Session, task: Task):
    """When did this task last move to blocked? Falls back to updated_at only if
    no status audit exists (e.g. created directly as blocked before auditing)."""
    import json

    logs = db.scalars(
        select(AuditLog)
        .where(
            AuditLog.action == "task_status",
            AuditLog.entity_type == "task",
            AuditLog.entity_id == task.id,
        )
        .order_by(AuditLog.at.desc())
    ).all()
    for log in logs:
        try:
            if json.loads(log.detail or "{}").get("status") == "blocked":
                return log.at if log.at.tzinfo else log.at.replace(tzinfo=timezone.utc)
        except (ValueError, TypeError):
            continue
    # no status-change audit: treat the task's own updated_at as the marker
    return task.updated_at if task.updated_at.tzinfo else task.updated_at.replace(tzinfo=timezone.utc)


def _already_notified_today(db: Session, user_id: int, kind: NotificationKind, task_id: int) -> bool:
    existing = db.scalar(
        select(Notification.id).where(
            Notification.user_id == user_id,
            Notification.kind == kind,
            Notification.task_id == task_id,
            Notification.created_at >= clock.day_start(clock.today()),
        ).limit(1)
    )
    return existing is not None


def sweep(db: Session) -> dict:
    """R2 + R3. Cheap full-scan rules; idempotent per day."""
    today = clock.today()
    flagged = 0
    notified = 0

    # R2: stale blocked -> auto-flag for huddle.
    # Staleness is measured against the last *status* change, recorded in the
    # audit log, NOT updated_at: our own raise_at_huddle write would otherwise
    # bump updated_at and reset the clock, killing the daily re-notification.
    stale_cutoff = utcnow() - timedelta(days=7)
    blocked = db.scalars(select(Task).where(Task.status == TaskStatus.blocked)).all()
    for t in blocked:
        last_blocked_at = _last_blocked_at(db, t)
        if last_blocked_at is not None and last_blocked_at < stale_cutoff:
            if not t.raise_at_huddle:
                t.raise_at_huddle = True
                flagged += 1
                log_action(db, None, "auto_flag_stale_blocked", "task", t.id)
            if not _already_notified_today(db, t.owner_id, NotificationKind.stale_blocked, t.id):
                push(
                    db,
                    t.owner_id,
                    NotificationKind.stale_blocked,
                    f"Blocked for over a week: {t.title}",
                    task_id=t.id,
                )
                notified += 1

    # R3: approval due within 3 days
    horizon = today + timedelta(days=3)
    approaching = db.scalars(
        select(Task).where(
            Task.approval_due.is_not(None),
            Task.approval_due <= horizon,
            Task.approval_due >= today,
            Task.status != TaskStatus.done,
        )
    ).all()
    for t in approaching:
        if not _already_notified_today(db, t.owner_id, NotificationKind.approval_due, t.id):
            push(
                db,
                t.owner_id,
                NotificationKind.approval_due,
                f"{t.approval_needed or 'Approval'} due {t.approval_due.isoformat()}: {t.title}",
                task_id=t.id,
            )
            notified += 1

    # R4: overdue keys -> webhook (once per day per issue). The dedup marker
    # must be COMMITTED before the event is posted, or a rollback would cause
    # duplicate external notifications on the next sweep.
    pending_events: list[tuple[str, str, dict]] = []
    open_overdue = db.scalars(
        select(KeyIssue)
        .where(KeyIssue.returned_at.is_(None), KeyIssue.due_back.is_not(None),
               KeyIssue.due_back < today)
        .options(selectinload(KeyIssue.key))
    ).all()
    for issue in open_overdue:
        if _already_logged_today(db, "key_overdue_posted", "key_issue", issue.id):
            continue
        days = (today - issue.due_back).days
        name = (
            f"Key #{issue.key.registry_no} {issue.key.label}"
            if issue.key.registry_no
            else f"Key {issue.key.label}"
        )
        pending_events.append((
            "key_overdue",
            f"{name} is {days} day{'s' if days != 1 else ''} overdue, "
            f"held by {issue.holder}, due back {issue.due_back}",
            {"key_id": issue.key_id, "label": issue.key.label,
             "registry_no": issue.key.registry_no, "holder": issue.holder,
             "due_back": issue.due_back.isoformat(), "days_overdue": days},
        ))
        log_action(db, None, "key_overdue_posted", "key_issue", issue.id)

    digest_notified = digest_reminder(db, clock.now())

    db.commit()
    for event, text_, data in pending_events:
        post_event(event, text_, data)
    overdue_posted = len(pending_events)
    return {
        "stale_blocked_flagged": flagged,
        "notifications_sent": notified,
        "overdue_keys_posted": overdue_posted,
        "digest_notified": digest_notified,
    }


def _digest_text(db: Session, week_start: date) -> str:
    """Names last week's ISO week; says whether it is uploaded through Sunday: incidents
    always, walk-ups when there are any (walk-ups through Friday cover the closed weekend)."""
    last_sunday = week_start - timedelta(days=1)
    week = last_sunday.isocalendar().week
    bounds = dataset_bounds(db)
    through = [accounted_through(ds, hi) for ds, (_, hi) in bounds.items()
               if ds == "incident" or hi is not None]
    if all(t is not None and t >= last_sunday for t in through):
        return f"Week {week} ticket digest is ready to review and send"
    return f"Week {week} digest: last week's exports aren't uploaded yet"


def digest_reminder(db: Session, now: datetime) -> int:
    """Ticket digest reminder: one `ticket_digest` notification per active user who manages
    tickets, per ISO week, the week starting Monday 00:00 local time. `now` must be aware.
    Adds (does not commit) the notifications; returns how many were added."""
    local = now.astimezone(clock.zone())
    week_start = local.date() - timedelta(days=local.weekday())
    since = clock.day_start(week_start)
    already = set(db.scalars(
        select(Notification.user_id).where(
            Notification.kind == NotificationKind.ticket_digest,
            Notification.created_at >= since,
        )
    ))
    active = db.scalars(select(User).where(User.status == UserStatus.active)).all()
    due = [u for u in active if u.id not in already and has(db, u, "tickets", Level.manage)]
    if due:
        text = _digest_text(db, week_start)
        created = now.astimezone(timezone.utc)  # stored in UTC like utcnow()
        db.add_all(Notification(user_id=u.id, kind=NotificationKind.ticket_digest, text=text,
                                created_at=created) for u in due)
    return len(due)


def _already_logged_today(db: Session, action: str, entity_type: str, entity_id: int) -> bool:
    row = db.scalar(
        select(AuditLog).where(
            AuditLog.action == action,
            AuditLog.entity_type == entity_type,
            AuditLog.entity_id == entity_id,
            AuditLog.at >= clock.day_start(clock.today()),
        )
    )
    return row is not None
