"""Admin-editable app settings: DB (app.models.AppSetting, JSON-encoded) wins, falling
back to app.config.Settings' values, and for the organisation profile then the pack's, when no
row exists for a key. `default_profile_id` is the exception: `seed_default_joiner` writes its
row once at startup, so it is always read by id (a renamed joiner profile stays the default).

The single read path, `get_setting`, is also how app.access._modules_off and
routes/auth.py's register/login pick up the effective value -- nobody else should read
app.models.AppSetting directly."""
from __future__ import annotations

import json
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app import pack
from app.access import ALWAYS_ON, DEFAULT_JOINER, MODULES
from app.config import get_settings
from app.models import AccessProfile, AppSetting

# The only keys a setting row may hold; routes/settings.py's PATCH rejects any other
# key with 422 (schema extra="forbid").
SETTINGS_KEYS = (
    "org_name",
    "short_name",
    "division",
    "timezone",
    "fy_start_month",
    "banner",
    "email_domains",
    "ticket_system_url",
    "ticket_system_name",
    "dataset_labels",
    "storage_label",
    "weekly_recipient",
    "weekly_label",
    "approval_required",
    "session_hours",
    "default_profile_id",
    "modules_off",
)


def profile_defaults() -> dict[str, Any]:
    """The organisation profile's values (app.org_profile) with no database row: the environment's
    where set, else the pack's."""
    settings = get_settings()
    defaults = dict(pack.value("ORG_DEFAULTS"))
    if settings.allowed_email_domain:
        defaults["email_domains"] = [settings.allowed_email_domain.lower()]
    if settings.servicenow_url:
        defaults["ticket_system_url"] = settings.servicenow_url.rstrip("/")
        defaults["ticket_system_name"] = defaults["ticket_system_name"] or "ServiceNow"
    return defaults


def _defaults() -> dict[str, Any]:
    """Today's config as the settings' defaults. `default_profile_id` has no fallback:
    its row is seeded at startup (`seed_default_joiner`), so `None` here only means
    "not seeded yet"."""
    settings = get_settings()
    return {
        **profile_defaults(),
        "approval_required": True,
        "session_hours": settings.access_token_hours,
        "default_profile_id": None,
        "modules_off": [],
    }


def seed_default_joiner(db: Session) -> None:
    """Once ever: store the DEFAULT_JOINER profile's id as `default_profile_id`, so the
    setting follows the profile by id from then on. Run after app.access.seed_access."""
    if db.get(AppSetting, "default_profile_id") is not None:
        return
    profile_id = db.scalar(select(AccessProfile.id).where(AccessProfile.name == DEFAULT_JOINER))
    if profile_id is None:
        return
    set_setting(db, "default_profile_id", profile_id)
    db.commit()


def get_setting(db: Session, key: str) -> Any:
    if key not in SETTINGS_KEYS:
        raise ValueError(f"get_setting: unknown setting key {key!r}")
    row = db.get(AppSetting, key)
    if row is not None:
        return json.loads(row.value)
    return _defaults()[key]


def get_settings_payload(db: Session) -> dict[str, Any]:
    """Every setting's effective value, in one query for the overrides."""
    rows = {
        key: json.loads(value)  # columns, not rows: the session may hold older copies of those
        for key, value in db.execute(
            select(AppSetting.key, AppSetting.value).where(AppSetting.key.in_(SETTINGS_KEYS))
        )
    }
    fallback = _defaults()
    if "modules_off" in rows:  # Admin saves back what it is given: no module this tree lacks, nor one always on
        rows["modules_off"] = [m for m in rows["modules_off"] if m in MODULES and m not in ALWAYS_ON]
    if not pack.value("APPROVAL_OPTIONAL"):  # whatever an older version saved
        rows["approval_required"] = True
    return {key: rows.get(key, fallback[key]) for key in SETTINGS_KEYS}


def set_setting(db: Session, key: str, value: Any) -> None:
    if key not in SETTINGS_KEYS:
        raise ValueError(f"set_setting: unknown setting key {key!r}")
    encoded = json.dumps(value)
    row = db.get(AppSetting, key)
    if row is None:
        db.add(AppSetting(key=key, value=encoded))
    else:
        row.value = encoded
