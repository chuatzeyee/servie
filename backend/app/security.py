import secrets
from datetime import datetime, timedelta, timezone

import jwt
from passlib.context import CryptContext

from app.config import get_settings

pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")

# Precomputed hash of a throwaway value; used to spend ~equal time when the
# account does not exist, so login timing can't be used to enumerate emails.
_DUMMY_HASH = pwd_context.hash("timing-equalizer-not-a-real-password")


def hash_password(password: str) -> str:
    return pwd_context.hash(password)


def verify_password(plain: str, hashed: str) -> bool:
    if "\0" in plain:  # bcrypt raises on one: a wrong password, refused in the same time
        dummy_verify()
        return False
    return pwd_context.verify(plain, hashed)


def dummy_verify() -> None:
    pwd_context.verify("x", _DUMMY_HASH)


def create_access_token(user_id: int, role: str, hours: int | None = None, version: int = 0) -> str:
    """`version` is the user's `token_version` (app.deps refuses any other). `hours` is the `session_hours` setting; callers that don't have a `db` handy
    (e.g. tests minting a token directly) fall back to config's `access_token_hours`."""
    settings = get_settings()
    payload = {
        "sub": str(user_id),
        "role": role,
        "ver": version,
        "exp": datetime.now(timezone.utc) + timedelta(hours=hours if hours is not None else settings.access_token_hours),
    }
    return jwt.encode(payload, settings.secret_key, algorithm="HS256")


def create_view_as_token(viewer_id: int, target_id: int, version: int = 0) -> str:
    """A read-only "View as" session token: `sub` is the TARGET being viewed (so every
    gated route sees their access, not the viewer's), `va` is the viewer (the admin who
    started the session, for the read-only check and audit trail in deps.get_current_user)
    and `version` the viewer's `token_version`: the session ends with the viewer's password.
    Fixed 30-minute lifetime regardless of `access_token_hours`."""
    settings = get_settings()
    payload = {
        "sub": str(target_id),
        "va": str(viewer_id),
        "ver": version,
        "exp": datetime.now(timezone.utc) + timedelta(minutes=30),
    }
    return jwt.encode(payload, settings.secret_key, algorithm="HS256")


DEVICE = "device"  # the audience of a device token: decode_token refuses any token that has one
DEVICE_DAYS = 180


def create_device_token(user_id: int) -> str:
    """Says that this browser has signed in as `user_id` before, and nothing else: it opens nothing."""
    payload = {
        "sub": str(user_id), "aud": DEVICE, "jti": secrets.token_urlsafe(12),
        "exp": datetime.now(timezone.utc) + timedelta(days=DEVICE_DAYS),
    }
    return jwt.encode(payload, get_settings().secret_key, algorithm="HS256")


def device_id(token: str | None, user_id: int) -> str:
    """Which of the browsers that `user_id` has signed in from sent `token`; empty for any other."""
    if not token:
        return ""
    try:
        payload = jwt.decode(token, get_settings().secret_key, algorithms=["HS256"], audience=DEVICE)
    except jwt.PyJWTError:
        return ""
    return payload["jti"] if payload.get("sub") == str(user_id) else ""


def decode_token(token: str) -> dict:
    settings = get_settings()
    return jwt.decode(token, settings.secret_key, algorithms=["HS256"])
