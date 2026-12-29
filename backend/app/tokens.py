"""What the app's own tokens share: display screens' (app.display_auth) and upload keys'
(app.upload_keys)."""

from __future__ import annotations

import hashlib
from datetime import datetime, timezone


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def aware(stamp: datetime | None) -> datetime | None:
    """SQLite drops tzinfo: a naive stored timestamp is the UTC it was written as."""
    if stamp is None:
        return None
    return stamp if stamp.tzinfo else stamp.replace(tzinfo=timezone.utc)


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()
