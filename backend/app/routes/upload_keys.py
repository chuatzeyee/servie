"""Upload keys for a job that uploads ServiceNow exports: admins list, create and
revoke them here, and the job checks the key it was given with GET /me.

A key's token (app.upload_keys) is shown once, in the answer that creates it; only its SHA-256
is kept. POST /api/tickets/upload takes a key in place of a user token and files the batch
under the admin who made the key; every other endpoint refuses it.
"""

from __future__ import annotations

from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.access import Level, require_access
from app.audit import log_action
from app.db import MAX_DB_ID, get_db
from app.envelope import ok
from app.limiter import limiter
from app.models import UploadKey, User
from app.tokens import aware, token_hash, utc_now
from app.upload_keys import key_status, new_upload_token, upload_key_only

router = APIRouter(prefix="/api/upload-keys", tags=["upload-keys"])

admin_manage = require_access("admin", Level.manage)


class UploadKeyIn(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    name: str = Field(min_length=1, max_length=60)


def _stamp(value: datetime | None) -> str | None:
    return aware(value).isoformat() if value else None


def _key_out(db: Session, key: UploadKey) -> dict:
    creator = key.created_by
    return {
        "id": key.id,
        "name": key.name,
        "created_by": creator.full_name if creator else None,
        "created_at": _stamp(key.created_at),
        "last_used_at": _stamp(key.last_used_at),
        "revoked_at": _stamp(key.revoked_at),
        "status": key_status(db, key),
    }


@router.get("")
@limiter.limit("60/minute")
def list_keys(
    request: Request, user: User = Depends(admin_manage), db: Session = Depends(get_db)
) -> dict:
    """Every key, newest first, without its token."""
    keys = db.scalars(
        select(UploadKey)
        .options(selectinload(UploadKey.created_by))
        .order_by(UploadKey.created_at.desc(), UploadKey.id.desc())
    ).all()
    return ok([_key_out(db, k) for k in keys])


@router.post("", status_code=status.HTTP_201_CREATED)
@limiter.limit("5/minute")
def create_key(
    request: Request,
    body: UploadKeyIn,
    user: User = Depends(admin_manage),
    db: Session = Depends(get_db),
) -> dict:
    """A new key acting for the calling admin: the token in the answer is shown once and never
    stored."""
    token = new_upload_token()
    key = UploadKey(
        name=body.name, token_hash=token_hash(token), created_by=user, created_at=utc_now()
    )
    db.add(key)
    db.flush()
    log_action(db, user.id, "create_upload_key", "upload_key", key.id, {"name": key.name})
    db.commit()
    return ok({**_key_out(db, key), "token": token})


@router.get("/me")
@limiter.limit("30/minute")
def whoami(request: Request, key: UploadKey = Depends(upload_key_only)) -> dict:
    """The calling key's name and maker, for the sync's check. A read, not a use: last_used_at
    records uploads only."""
    creator = key.created_by
    return ok({"name": key.name, "created_by": creator.full_name if creator else None})


@router.delete("/{key_id}")
@limiter.limit("30/minute")
def revoke_key(
    request: Request,
    key_id: int,
    user: User = Depends(admin_manage),
    db: Session = Depends(get_db),
) -> dict:
    """Revoke a key at once: its next upload is refused. Revoking twice is a no-op."""
    key = db.get(UploadKey, key_id) if 1 <= key_id <= MAX_DB_ID else None
    if key is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Upload key not found")
    if key.revoked_at is None:
        key.revoked_at = utc_now()
        log_action(db, user.id, "revoke_upload_key", "upload_key", key.id, {"name": key.name})
        db.commit()
    return ok(_key_out(db, key))
