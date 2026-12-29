"""Who this installation belongs to: names, time zone, e-mail domains, ticket system and labels.

Values come from the Admin settings, then the environment, then the pack (app.app_settings).
Read them only through `get_profile()`, when they are needed and never at import: today it is one
value for the whole process, and a later stage makes it depend on the organisation of the request.
"""
from __future__ import annotations

import logging
import re
import threading
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

from sqlalchemy.orm import Session

import app.db as db_module
from app import pack
from app.app_settings import get_settings_payload, profile_defaults

log = logging.getLogger(__name__)
DEFAULT_PORTS = {"http": 80, "https": 443}
RETRY_PAUSE_S = 5  # between failed retries, so that a slow or failing database is left alone


@dataclass(frozen=True)
class OrgProfile:
    name: str
    short_name: str  # the IT team's own name
    division: str  # as the request page says it: "For {division} staff"
    timezone: str
    fy_start_month: int
    banner: str  # empty: none is shown
    email_domains: tuple[str, ...]  # who may register; empty: anyone, always with approval
    ticket_system_url: str  # empty: no links back to it
    ticket_system_name: str  # may be empty
    dataset_labels: dict[str, str]  # by dataset: "interaction" and "incident"
    storage_label: str
    weekly_recipient: str
    weekly_label: str
    email_label: str  # the pack's wording for the sign-in email field; not a setting
    title_label: str  # and for a person's title
    approver: str  # and for whoever approves an account
    storage_item: str  # one thing that storage_label is about; the pack's too


def _build(values: dict[str, Any]) -> OrgProfile:
    return OrgProfile(
        name=values["org_name"],
        short_name=values["short_name"],
        division=values["division"],
        timezone=values["timezone"],
        fy_start_month=values["fy_start_month"],
        banner=values["banner"],
        email_domains=tuple(values["email_domains"]),
        ticket_system_url=values["ticket_system_url"],
        ticket_system_name=values["ticket_system_name"],
        dataset_labels=dict(values["dataset_labels"]),
        storage_label=values["storage_label"],
        weekly_recipient=values["weekly_recipient"],
        weekly_label=values["weekly_label"],
        email_label=pack.value("ORG_DEFAULTS")["email_label"],
        title_label=pack.value("ORG_DEFAULTS")["title_label"],
        approver=pack.value("ORG_DEFAULTS")["approver"].format(team=values["short_name"]),
        storage_item=pack.value("ORG_DEFAULTS")["storage_item"],
    )


_profile: OrgProfile | None = None
_stale = False  # the last read failed: what is held may be older than the database
_retry_at = 0.0  # time.monotonic() before which a failed retry is not repeated
_lock = threading.Lock()


def get_profile() -> OrgProfile:
    """The loaded profile; the environment's and the pack's values until one is loaded. After a
    read that failed, one caller at a time tries again; the others get the last good values at once.

    For wording and links. A decision about who may enter reads the database (routes/auth.py)."""
    if _retry_due() and _lock.acquire(blocking=False):
        try:
            if _retry_due():  # not if another caller has just tried
                _retry()
        finally:
            _lock.release()
    return _profile or _build(profile_defaults())


def load_profile(db: Session) -> OrgProfile:
    """Read the profile again: at startup and after any change to the settings.

    One at a time, read and store together: otherwise the older of two reads could be stored last."""
    with _lock:
        return _read(db)


def reload_profile(db: Session) -> None:
    """After a change that is saved: a read that fails is not the change's failure, and get_profile
    tries it again."""
    try:
        load_profile(db)
    except Exception:  # noqa: BLE001
        log.exception("the organisation profile could not be read after a change")


def _retry_due() -> bool:
    return _stale and time.monotonic() >= _retry_at


def _retry() -> None:
    """Holding the lock. In a session of its own: a caller's may be in a transaction that began
    before the last save, and would store the older values as current."""
    global _retry_at
    try:
        with db_module.SessionLocal() as db:
            _read(db)
    except Exception:  # noqa: BLE001 (the last good values still serve)
        _retry_at = time.monotonic() + RETRY_PAUSE_S
        log.exception("the organisation profile could not be read again")


def _read(db: Session) -> OrgProfile:
    """Holding the lock."""
    global _profile, _stale
    try:
        _profile = _build(get_settings_payload(db))
    except Exception:
        _stale = True
        raise
    _stale = False
    return _profile


def ticket_words() -> dict[str, str]:
    """The pack's wording about tickets, with the profile's own names in it."""
    p = get_profile()
    return {
        key: text.format(team=p.short_name, recipient=p.weekly_recipient, **p.dataset_labels)
        for key, text in pack.value("TICKET_WORDS").items()
    }


def picture_name() -> str:
    """How the file name of a ticket summary picture begins; its dates follow."""
    team = re.sub(r"[^a-z0-9]+", "_", get_profile().short_name.lower()).strip("_")
    return f"{team or 'it'}_ticket_summary"


def page_words() -> dict[str, Any]:
    """The names that the app's pages use, for anyone signed in (GET /api/profile is open to all)."""
    p, words = get_profile(), ticket_words()
    # a pack may name the reader in these two; without a reader the report goes by its title
    heading, note = (words["weekly_heading"], words["weekly_note"]) if p.weekly_recipient else ("", "")
    return {
        "dataset_labels": p.dataset_labels,
        "storage_label": p.storage_label,
        "storage_item": p.storage_item,
        "storage_note": pack.value("ORG_DEFAULTS")["storage_note"],
        "storage_title": pack.value("ORG_DEFAULTS")["storage_title"],
        "weekly_heading": heading or p.weekly_label,
        "weekly_note": note or f"The {p.weekly_label} always covers both.",
        "picture_name": picture_name(),
        **{key: words[key] for key in ("uploads", "alerts_reason", "facilities_reason")},
        **pack.value("PAGE_WORDS"),
    }


def mid_sentence(name: str) -> str:
    """A name as it reads inside a sentence: "storage device", but "USB"."""
    return name if name[1:2].isupper() else name[:1].lower() + name[1:]


def ticket_system() -> dict[str, Any]:
    """What the pages need to link to it, for anyone signed in (GET /api/profile is open to all)."""
    p = get_profile()
    return {
        "name": p.ticket_system_name,
        "url": p.ticket_system_url,
        "incident_type_field": pack.value("INCIDENT_TYPE_FIELD"),
        "direct_upload": pack.value("ORG_DEFAULTS")["direct_upload"],
    }


def ticket_system_cors(origin: str | None) -> dict[str, str]:
    """The header that lets the ticket system's own page, and no other site, read an answer."""
    allowed = _origin(get_profile().ticket_system_url)
    return {"Access-Control-Allow-Origin": allowed} if allowed and origin == allowed else {}


def _origin(address: str) -> str | None:
    """The address's origin as a browser sends it: lower case, with no default port."""
    try:
        parts = urlsplit(address)
        port = parts.port
    except ValueError:  # an environment value that is no address
        return None
    if not parts.hostname:
        return None
    shown = "" if port in (None, DEFAULT_PORTS.get(parts.scheme)) else f":{port}"
    return f"{parts.scheme}://{parts.hostname}{shown}"


def pack_logo(theme: str) -> bytes | None:
    """The pack's own logo for the "dark" or "light" theme, used until one is uploaded."""
    path: Path | None = pack.value("LOGOS").get(theme)
    return path.read_bytes() if path else None
