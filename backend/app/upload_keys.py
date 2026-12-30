"""Upload keys: unattended uploads of ServiceNow exports by a job, nightly for example.

An admin creates a key in Ticket Analyser settings (app.routes.upload_keys) and the job sends
its token as a bearer token. The token is opaque random text, never a JWT, so get_current_user
(and with it every other endpoint) can never accept it. Only two routes take it: POST
/api/tickets/upload through upload_actor (a key, or any user token as before) and
GET /api/upload-keys/me through upload_key_only (a key and nothing else). The database holds the
token's SHA-256 (a 256-bit random secret needs no slow hash). A key works while it is not revoked
and the admin who created it still exists, is active and has admin: manage: disabling, demoting
or deleting that admin stops every key they made. An upload made with a key is filed under its
creator.
"""

from __future__ import annotations

import logging
import secrets
from dataclasses import dataclass

from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials
from sqlalchemy import select
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session, joinedload

from app.access import Level, has, require_module_on
from app.db import get_db
from app.deps import bearer, resolve_user
from app.models import UploadKey, User, UserStatus
from app.tokens import token_hash, utc_now

logger = logging.getLogger(__name__)

UPLOAD_PREFIX = "svcu_"
TOKEN_BYTES = 32
KEY_REFUSED = "This upload key no longer works. Create a new one in Ticket Analyser settings."
KEY_ONLY = "This needs an upload key, not a sign-in token. Create one in Ticket Analyser settings."


def new_upload_token() -> str:
    return UPLOAD_PREFIX + secrets.token_urlsafe(TOKEN_BYTES)


def key_status(db: Session, key: UploadKey) -> str:
    """active | revoked | inactive (its creator is gone, not active or no longer has admin:
    manage)."""
    if key.revoked_at is not None:
        return "revoked"
    creator: User | None = key.created_by
    if creator is None or creator.status != UserStatus.active:
        return "inactive"
    if not has(db, creator, "admin", Level.manage):
        return "inactive"
    return "active"


@dataclass(frozen=True)
class Uploader:
    """Who is uploading: a signed-in user, or an upload key acting for the admin who made it."""

    user: User  # the batch's uploaded_by: the signed-in user, or the key's creator
    key: UploadKey | None

    def audit_detail(self, rows: int) -> dict:
        """The upload_ticket_batch audit detail; a key adds which key delivered the file."""
        if self.key is None:
            return {"rows": rows}
        return {"rows": rows, "via_key": self.key.id, "key_name": self.key.name}


def _working_key(db: Session, token: str) -> UploadKey:
    key = db.scalar(
        select(UploadKey)
        .options(joinedload(UploadKey.created_by))
        .where(UploadKey.token_hash == token_hash(token))
    )
    if key is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, KEY_REFUSED)
    state = key_status(db, key)
    if state != "active":
        logger.warning("Upload key %s refused: %s", key.id, state)
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, KEY_REFUSED)
    return key


def upload_actor(
    request: Request,
    creds: HTTPAuthorizationCredentials | None = Depends(bearer),
    db: Session = Depends(get_db),
) -> Uploader:
    """FastAPI dependency for POST /api/tickets/upload only (never add it to another route):
    an upload key, or a user token exactly as get_current_user takes it from someone with
    tickets: edit (a view-as token is refused -- this is a POST). While tickets is switched
    off, a key is refused too."""
    if creds is None or not creds.credentials.startswith(UPLOAD_PREFIX):
        if creds is None:
            raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Not authenticated")
        user = resolve_user(creds.credentials, request.method, db)
        if not has(db, user, "tickets", Level.edit):
            raise HTTPException(status.HTTP_403_FORBIDDEN, "You don't have access to this. Ask an administrator")
        return Uploader(user=user, key=None)
    key = _working_key(db, creds.credentials)
    require_module_on(db, "tickets")
    return Uploader(user=key.created_by, key=key)


def upload_key_only(
    creds: HTTPAuthorizationCredentials | None = Depends(bearer),
    db: Session = Depends(get_db),
) -> UploadKey:
    """FastAPI dependency for GET /api/upload-keys/me only: an upload key and nothing else, so
    the sync can check the key it was given; a user token is refused."""
    if creds is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Not authenticated")
    if not creds.credentials.startswith(UPLOAD_PREFIX):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, KEY_ONLY)
    return _working_key(db, creds.credentials)


def record_use(db: Session, key: UploadKey) -> None:
    """Note the key's last upload once that upload has committed. Best effort: a locked database
    (another write committing on a slow disk) must not fail an upload that already landed."""
    # read while loaded: the rollback expires key, and key.id would then query the busy database
    key_id = key.id
    key.last_used_at = utc_now()
    try:
        db.commit()
    except OperationalError:
        db.rollback()
        logger.warning("Upload key %s: last use not recorded (database busy)", key_id)
