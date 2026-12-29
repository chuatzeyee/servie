from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.access import Level, _modules_off, has, require_access, require_module_on
from app.audit import log_action
from app.db import get_db
from app.envelope import ok
from app.first_start import require_set_up
from app.limiter import limiter
from app.models import (
    IntakeRequest,
    NotificationKind,
    Task,
    User,
    UserStatus,
)
from app.notify import push
from app.org_profile import get_profile
from app.routes.reference import _drop_unlisted
from app.schemas import IntakeIn, IntakeOut

router = APIRouter(prefix="/api/intake", tags=["intake"])

requests_view = require_access("requests", Level.view)
requests_edit = require_access("requests", Level.edit)


@router.post("", status_code=status.HTTP_201_CREATED)
@limiter.limit("5/minute")
def submit_request(request: Request, body: IntakeIn, db: Session = Depends(get_db)):
    """Public IT request form: no login. Quarantined until an engineer accepts."""
    require_set_up(db)
    require_module_on(db, "requests")
    req = IntakeRequest(
        requester_name=body.requester_name.strip(),
        requester_email=body.requester_email.lower().strip(),
        location=body.location.strip(),
        summary=body.summary.strip(),
        detail=body.detail,
    )
    db.add(req)
    db.flush()
    log_action(db, None, "intake_submitted", "intake", req.id)
    # Notify only those who manage requests (not everyone who can triage) to bound
    # unauthenticated fan-out. The Requests inbox is the source of truth; the
    # notification is a nudge.
    active = db.scalars(select(User).where(User.status == UserStatus.active)).all()
    for recipient in (u for u in active if has(db, u, "requests", Level.manage)):
        push(
            db,
            recipient.id,
            NotificationKind.request_new,
            f"New IT request from {req.requester_name}: {req.summary}",
        )
    db.commit()
    return ok({"id": req.id, "message": f"Request received. The {get_profile().short_name} team will be in touch."})


@router.get("")
def list_requests(
    status_filter: str | None = None,
    user: User = Depends(requests_view),
    db: Session = Depends(get_db),
):
    stmt = select(IntakeRequest).order_by(IntakeRequest.created_at.desc())
    if status_filter:
        stmt = stmt.where(IntakeRequest.status == status_filter)
    rows = db.scalars(stmt).all()
    return ok([IntakeOut.model_validate(r).model_dump() for r in rows])


@router.post("/{request_id}/accept", status_code=status.HTTP_201_CREATED)
def accept_request(
    request_id: int,
    user: User = Depends(requests_edit),
    db: Session = Depends(get_db),
):
    req = db.get(IntakeRequest, request_id)
    if req is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Request not found")
    if req.status != "new":
        raise HTTPException(status.HTTP_409_CONFLICT, "Request already handled")
    if "tasks" in _modules_off(db):  # accepted without a task, which nobody could open
        req.status = "accepted"
        log_action(db, user.id, "intake_accepted", "intake", req.id)
        db.commit()
        return ok({"task_id": None})
    task = Task(
        title=req.summary[:300],
        description=(
            f"IT request from {req.requester_name} ({req.requester_email})"
            + (f", {req.location}" if req.location else "")
            + (f"\n\n{req.detail}" if req.detail else "")
        ),
        category="request",
        owner_id=user.id,
        external_stakeholders=f"{req.requester_name} ({req.requester_email})",
    )
    db.add(task)
    db.flush()
    _drop_unlisted(db, task)
    req.status = "accepted"
    req.converted_task_id = task.id
    log_action(db, user.id, "intake_accepted", "intake", req.id, {"task_id": task.id})
    db.commit()
    return ok({"task_id": task.id})


@router.post("/{request_id}/decline")
def decline_request(
    request_id: int,
    user: User = Depends(requests_edit),
    db: Session = Depends(get_db),
):
    req = db.get(IntakeRequest, request_id)
    if req is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Request not found")
    if req.status != "new":
        raise HTTPException(status.HTTP_409_CONFLICT, "Request already handled")
    req.status = "declined"
    log_action(db, user.id, "intake_declined", "intake", req.id)
    db.commit()
    return ok()
