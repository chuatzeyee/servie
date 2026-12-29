"""Admin-editable app settings: GET/PATCH /api/settings, both `admin: manage`. The
keys live in app.app_settings.SETTINGS_KEYS; nothing else (in particular, no secret
config value) is ever returned here."""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import pack
from app.access import ALWAYS_ON, MODULES, Level, require_access
from app.app_settings import get_settings_payload, set_setting
from app.audit import log_action
from app.db import get_db
from app.envelope import ok
from app.models import AccessProfile, OrgLogo, ProfileGrant, User
from app.org_profile import reload_profile
from app.schemas import SettingsPatch

router = APIRouter(prefix="/api/settings", tags=["settings"])

admin_manage = require_access("admin", Level.manage)


def _grants_admin_manage(db: Session, profile_id: int | None) -> bool:
    if profile_id is None:
        return False
    return (
        db.scalar(
            select(ProfileGrant.profile_id).where(
                ProfileGrant.profile_id == profile_id,
                ProfileGrant.module == "admin",
                ProfileGrant.level == Level.manage.name,
            )
        )
        is not None
    )


def _payload(db: Session) -> dict[str, Any]:
    """Every setting, whether the logo shown is an uploaded one, which can be removed, and whether
    approval can be switched off here."""
    uploaded = db.scalar(select(OrgLogo.id).limit(1)) is not None
    return {
        **get_settings_payload(db),
        "logo_uploaded": uploaded,
        "approval_optional": pack.value("APPROVAL_OPTIONAL"),
    }


@router.get("")
def get_settings_route(admin: User = Depends(admin_manage), db: Session = Depends(get_db)):
    return ok(_payload(db))


@router.patch("")
def update_settings(
    body: SettingsPatch, admin: User = Depends(admin_manage), db: Session = Depends(get_db)
):
    changes = body.model_dump(exclude_unset=True)
    for key, value in changes.items():
        if value is None:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"{key} cannot be null")

    if changes.get("approval_required") is False and not pack.value("APPROVAL_OPTIONAL"):
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            "New accounts always wait for approval: SVCLand cannot check that an email address "
            "belongs to the person who registers with it.",
        )

    if "modules_off" in changes:
        off = set(changes["modules_off"])
        allowed = set(MODULES) - ALWAYS_ON
        if not off <= allowed:
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_ENTITY,
                "modules_off can only name real modules, and never home or admin",
            )

    if "default_profile_id" in changes:
        if db.get(AccessProfile, changes["default_profile_id"]) is None:
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_ENTITY, "default_profile_id does not exist"
            )

    before = get_settings_payload(db)
    if {"approval_required", "default_profile_id"} & changes.keys():
        approval_required = changes.get("approval_required", before["approval_required"])
        default_profile_id = changes.get("default_profile_id", before["default_profile_id"])
        if not approval_required and _grants_admin_manage(db, default_profile_id):
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_ENTITY,
                "Sign-ups can't skip approval while the default joiner profile can manage "
                "Admin. Pick a different default profile, or keep approval on.",
            )

    if {"approval_required", "email_domains"} & changes.keys():
        approval_required = changes.get("approval_required", before["approval_required"])
        if not approval_required and not changes.get("email_domains", before["email_domains"]):
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_ENTITY,
                "Sign-ups can't skip approval while any email address can register. Add an "
                "allowed email domain, or keep approval on.",
            )

    for key, value in changes.items():
        if value == before[key]:
            continue
        set_setting(db, key, value)
        log_action(
            db, admin.id, "setting_update", "setting", None,
            {"before": {key: before[key]}, "after": {key: value}},
        )

    db.commit()
    reload_profile(db)
    return ok(_payload(db))
