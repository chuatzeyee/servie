"""The first administrator of a new installation (app.first_start), and the sample data that it or
Admin adds and removes (app.sample_data): /api/setup."""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app import sample_data
from app.access import ROLE_PROFILE, Level, require_access
from app.app_settings import set_setting
from app.audit import log_action
from app.db import get_db
from app.envelope import ok
from app.first_start import ALREADY, SET_UP, check_code, finished, needed
from app.limiter import limiter
from app.models import AccessProfile, AppMeta, Role, User, UserStatus
from app.org_profile import reload_profile
from app.routes.auth import signed_in
from app.schemas import SetupIn
from app.security import hash_password

router = APIRouter(prefix="/api/setup", tags=["setup"])

admin_manage = require_access("admin", Level.manage)


@router.get("")
@limiter.limit("240/minute")
def read_setup(request: Request, db: Session = Depends(get_db)) -> dict:
    return ok({"needed": needed(db)})


@router.post("", status_code=status.HTTP_201_CREATED)
def set_up(body: SetupIn, db: Session = Depends(get_db)) -> dict:
    """No limit by address here: behind a proxy it would be one for everybody, right code or not."""
    if not needed(db):
        raise HTTPException(status.HTTP_409_CONFLICT, ALREADY)
    check_code(body.code)
    password_hash = hash_password(body.password)  # slow: before the first write, which locks SQLite
    db.add(AppMeta(key=SET_UP, value="1"))
    try:
        db.flush()  # of two at once, the second waits here and is refused
    except IntegrityError:
        db.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, ALREADY)
    user = User(
        email=body.email.lower(),
        password_hash=password_hash,
        full_name=body.full_name,
        role=Role.admin,
        status=UserStatus.active,
        profile_id=db.scalar(select(AccessProfile.id).where(AccessProfile.name == ROLE_PROFILE[Role.admin])),
    )
    db.add(user)
    db.flush()
    for key in ("org_name", "short_name", "timezone"):
        set_setting(db, key, getattr(body, key))
    log_action(db, user.id, "setup", "user", user.id)
    db.commit()
    finished()
    reload_profile(db)
    return ok(signed_in(db, user))


@router.get("/sample")
def read_sample(admin: User = Depends(admin_manage), db: Session = Depends(get_db)) -> dict:
    return ok(sample_data.status_of(db))


@router.post("/sample", status_code=status.HTTP_201_CREATED)
def add_sample(admin: User = Depends(admin_manage), db: Session = Depends(get_db)) -> dict:
    sample_data.add(db, admin)
    return ok(sample_data.status_of(db))


@router.delete("/sample")
def remove_sample(admin: User = Depends(admin_manage), db: Session = Depends(get_db)) -> dict:
    sample_data.remove(db, admin)
    return ok(sample_data.status_of(db))
