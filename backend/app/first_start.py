"""The first start of a new installation: until its first administrator exists, the app is set up
with a one-time code that only someone who can read the server's log knows (routes/setup.py).

A database that has any user never needs this: no code is made or printed, and no page is shown.
"""
from __future__ import annotations

import logging
import secrets
import threading
import time

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import AppMeta, User

log = logging.getLogger(__name__)

SET_UP = "set_up"  # the AppMeta row that only one setup can insert
NOT_YET = "SVCLand is not set up yet. Open its address in a browser to set it up."
ALREADY = "SVCLand is already set up."

ALPHABET = "ACDEFGHJKMNPQRTUVWXY34679"  # without letters and digits that look alike
CODE_LENGTH = 12
WRONG_TRIES = 5
WINDOW_S = 60

_code = ""  # this process's code; empty when setup is not needed
_wrong: list[float] = []  # when the last wrong codes came, by time.monotonic()
_lock = threading.Lock()


def needed(db: Session) -> bool:
    return db.scalar(select(User.id).limit(1)) is None and db.get(AppMeta, SET_UP) is None


def require_set_up(db: Session) -> None:
    if needed(db):
        raise HTTPException(status.HTTP_409_CONFLICT, NOT_YET)


def announce(db: Session) -> None:
    """At each start: a new code in the log while setup is needed, and nothing otherwise."""
    global _code
    _code = ""
    if needed(db):
        _code = "".join(secrets.choice(ALPHABET) for _ in range(CODE_LENGTH))
        log.warning("SVCLand is not set up yet. Open it in a browser and enter this code: %s", _code)


def check_code(typed: str) -> None:
    """403 for a wrong code, and 429 after WRONG_TRIES of them in a minute from anyone: behind a proxy
    every address looks the same. The right code is always taken, so a stranger who keeps the limit
    full cannot keep the administrator out. That gives a guesser nothing: 25**12 codes are too many
    to try at any speed, and the next start makes a new one."""
    global _wrong
    plain = "".join(c for c in typed.upper() if c not in " -")
    if _code and secrets.compare_digest(plain.encode(), _code.encode()):
        return
    with _lock:
        now = time.monotonic()
        _wrong = [t for t in _wrong if now - t < WINDOW_S]
        if len(_wrong) >= WRONG_TRIES:
            raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "Too many wrong codes. Try again in a minute.")
        _wrong = [*_wrong, now]
    raise HTTPException(status.HTTP_403_FORBIDDEN, "Wrong code. The server prints it in its log when it starts.")


def finished() -> None:
    """The code is used up."""
    global _code
    _code = ""
