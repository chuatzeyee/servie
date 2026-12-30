"""The organisation profile as the sign-in page needs it, and the logo: /api/profile.

GET is open to anyone, so it returns only what those pages show, and the time
zone and year the app needs when it starts; the rest of the profile is in
/api/settings (`admin: manage`)."""
from __future__ import annotations

import hashlib
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from fastapi.concurrency import run_in_threadpool
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import pack
from app.access import Level, require_access
from app.audit import log_action
from app.db import get_db
from app.envelope import ok
from app.first_start import needed
from app.images import is_whole_image, sniff_image
from app.limiter import limiter
from app.models import OrgLogo, User
from app.org_profile import get_profile, pack_logo

router = APIRouter(prefix="/api/profile", tags=["profile"])

admin_manage = require_access("admin", Level.manage)

LOGO_ID = 1  # one row
MAX_LOGO_BYTES = 1024 * 1024
LOGO_TYPES = frozenset({"image/png", "image/jpeg", "image/webp"})


@router.get("")
@limiter.limit("240/minute")
def read_profile(request: Request, db: Session = Depends(get_db)) -> dict:
    p = get_profile()
    stored = db.scalar(select(OrgLogo.id).where(OrgLogo.id == LOGO_ID)) is not None
    return ok({
        "name": p.name,
        "short_name": p.short_name,
        "division": p.division,
        "email_label": p.email_label,
        "title_label": p.title_label,
        "approver": p.approver,
        "timezone": p.timezone,
        "fy_start_month": p.fy_start_month,
        "banner": p.banner,
        "email_domains": p.email_domains,
        **pack.value("REQUEST_EXAMPLES"),
        "has_logo": stored or pack_logo("dark") is not None,
        "setup_needed": needed(db),
    })


@router.get("/logo")
@limiter.limit("240/minute")
def read_logo(
    request: Request, theme: Literal["dark", "light"] = "dark", db: Session = Depends(get_db)
) -> Response:
    """The uploaded logo, the same for both themes, or the pack's own for `theme`."""
    logo = db.get(OrgLogo, LOGO_ID)
    data = logo.data if logo else pack_logo(theme)
    if data is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No logo")
    etag = f'"{hashlib.sha256(data).hexdigest()[:32]}"'
    headers = {
        "Cache-Control": "no-cache",  # kept, but checked each time: a new logo shows at once
        "ETag": etag,
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'",
    }
    if request.headers.get("if-none-match") == etag:
        return Response(status_code=status.HTTP_304_NOT_MODIFIED, headers=headers)
    return Response(data, media_type=logo.mime if logo else sniff_image(data), headers=headers)


async def _read_capped(request: Request) -> bytes:
    """The body, refused as soon as it passes the limit."""
    data = bytearray()
    async for chunk in request.stream():
        data += chunk
        if len(data) > MAX_LOGO_BYTES:
            raise HTTPException(
                status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, "The logo can be at most 1 MB. Choose a smaller one"
            )
    return bytes(data)


@router.put("/logo")
@limiter.limit("20/minute")
async def replace_logo(
    request: Request, admin: User = Depends(admin_manage), db: Session = Depends(get_db)
) -> dict:
    """The request body is the image itself, so nothing is read before the sign-in is checked."""
    data = await _read_capped(request)
    await run_in_threadpool(_store_logo, db, admin, data)  # it may wait for another write to end
    return ok({"has_logo": True})


def _store_logo(db: Session, admin: User, data: bytes) -> None:
    mime = sniff_image(data)
    if mime not in LOGO_TYPES:
        raise HTTPException(
            status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, "Use a PNG, JPEG or WebP image"
        )
    if not is_whole_image(data, mime):
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY, "This image is damaged or incomplete. Choose another"
        )
    db.merge(OrgLogo(id=LOGO_ID, mime=mime, data=data))
    log_action(db, admin.id, "setting_update", "setting", None,
               {"after": {"logo": {"mime": mime, "bytes": len(data)}}})
    db.commit()


@router.delete("/logo")
@limiter.limit("20/minute")
def remove_logo(
    request: Request, admin: User = Depends(admin_manage), db: Session = Depends(get_db)
) -> dict:
    """Remove the uploaded logo; the pack's own, if it has one, shows again."""
    logo = db.get(OrgLogo, LOGO_ID)
    if logo is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "There is no uploaded logo to remove")
    log_action(db, admin.id, "setting_update", "setting", None,
               {"before": {"logo": {"mime": logo.mime, "bytes": len(logo.data)}}})
    db.delete(logo)
    db.commit()
    return ok({"has_logo": pack_logo("dark") is not None})
