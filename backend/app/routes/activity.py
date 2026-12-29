"""Activity feed for administrators: what the team is doing.

Reads the audit log (written by every mutating route) and enriches each row
with a human label for the entity it touched.
"""

from __future__ import annotations

import json

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.access import Level, require_access
from app.db import get_db
from app.envelope import ok
from app.models import (
    Asset,
    AssetTemplate,
    AuditLog,
    Huddle,
    LeaveEntry,
    StorageLoan,
    Task,
    TicketBatch,
    TicketRule,
    User,
    Warehouse,
    WarehouseKey,
)
from app.org_profile import get_profile
from app.schemas import ActivityFeedItem, UserOut

router = APIRouter(prefix="/api/activity", tags=["activity"])

admin_manage = require_access("admin", Level.manage)


def _labels(db: Session, rows: list[AuditLog]) -> dict[tuple[str, int], str]:
    """Batch-resolve entity ids to short human labels."""
    wanted: dict[str, set[int]] = {}
    for r in rows:
        if r.entity_id is not None:
            wanted.setdefault(r.entity_type, set()).add(r.entity_id)

    out: dict[tuple[str, int], str] = {}

    def fill(etype: str, model, label_fn) -> None:
        ids = wanted.get(etype)
        if not ids:
            return
        for obj in db.scalars(select(model).where(model.id.in_(ids))).all():
            out[(etype, obj.id)] = label_fn(obj)

    fill("task", Task, lambda t: t.title[:80])
    fill("asset", Asset, lambda a: a.inventory_number)
    fill("loan", StorageLoan, lambda l: f"{get_profile().storage_item} loan #{l.id}")
    fill("huddle", Huddle, lambda h: h.title[:80])
    fill("leave", LeaveEntry, lambda e: f"{e.leave_type.value} leave {e.start_date}")
    fill("ticket_batch", TicketBatch, lambda b: b.filename[:80])
    fill("ticket_rule", TicketRule, lambda r: r.label[:80])
    fill("template", AssetTemplate, lambda t: t.name[:80])
    fill("warehouse", Warehouse, lambda w: w.name[:80])
    fill("key", WarehouseKey, lambda k: k.label[:80])
    fill("user", User, lambda u: u.full_name)
    return out


@router.get("")
def feed(
    before_id: int | None = None,
    limit: int = 50,
    user: User = Depends(admin_manage),
    db: Session = Depends(get_db),
):
    limit = max(1, min(limit, 100))
    stmt = (
        select(AuditLog)
        .options(selectinload(AuditLog.actor))
        .order_by(AuditLog.id.desc())
        .limit(limit)
    )
    if before_id is not None:
        stmt = stmt.where(AuditLog.id < before_id)
    rows = db.scalars(stmt).all()
    labels = _labels(db, rows)
    items = []
    for r in rows:
        try:
            parsed = json.loads(r.detail) if r.detail else {}
            detail = parsed if isinstance(parsed, dict) else {"value": parsed}
        except ValueError:
            detail = {}
        items.append(
            ActivityFeedItem(
                id=r.id,
                actor=UserOut.model_validate(r.actor) if r.actor else None,
                action=r.action,
                entity_type=r.entity_type,
                entity_id=r.entity_id,
                entity_label=labels.get((r.entity_type, r.entity_id or -1), ""),
                detail=detail,
                at=r.at.isoformat() + ("" if r.at.tzinfo else "+00:00"),
            ).model_dump()
        )
    return ok(items)
