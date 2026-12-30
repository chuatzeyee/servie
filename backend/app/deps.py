import jwt as pyjwt
from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import User, UserStatus
from app.security import decode_token

bearer = HTTPBearer(auto_error=False)

_SAFE_METHODS = frozenset({"GET", "HEAD", "OPTIONS"})


def resolve_user(token: str, method: str, db: Session) -> User:
    """Decodes `token` into its user, enforcing the "View as" rules for a view-as token
    (one carrying a `va` claim): read-only for `method` (checked before anything else,
    so it also blocks starting another view-as -- that's a POST), and the viewer must
    still exist, be active, and hold admin: manage.

    `method` is required (not optional) on purpose: every caller of this -- not just
    get_current_user -- must state the HTTP method it's deciding for, so a view-as
    session can't accidentally get write access because a caller forgot to pass one."""
    try:
        payload = decode_token(token)
    except pyjwt.PyJWTError:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid or expired token")

    viewer_id = payload.get("va")
    if viewer_id is not None and method not in _SAFE_METHODS:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "You can't change anything while viewing as someone else.")

    user = db.get(User, int(payload["sub"]))
    if user is None or user.status != UserStatus.active:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Account not active")

    signed_in = user  # whose password this sign-in began with
    if viewer_id is not None:
        # Local import: app.access imports get_current_user from this module at module
        # load time, so importing it back at module level here would be circular.
        from app.access import Level, has

        viewer = db.get(User, int(viewer_id))
        if viewer is None or viewer.status != UserStatus.active or not has(
            db, viewer, "admin", Level.manage
        ):
            raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid or expired token")
        signed_in = viewer

    if payload.get("ver", 0) != signed_in.token_version:  # none: from before there were versions
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid or expired token")

    return user


def get_current_user(
    request: Request,
    creds: HTTPAuthorizationCredentials | None = Depends(bearer),
    db: Session = Depends(get_db),
) -> User:
    if creds is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Not authenticated")
    return resolve_user(creds.credentials, request.method, db)

