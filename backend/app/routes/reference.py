"""The lists an administrator edits, which other records point at by key: /api/reference.

Anyone signed in reads them; changing one is `admin: manage`."""
from __future__ import annotations

import re
import unicodedata
from collections.abc import Collection
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, inspect, select, update
from sqlalchemy.orm import InstrumentedAttribute, Session

from app.access import Level, require_access
from app.audit import log_action
from app.db import get_db
from app.deps import get_current_user
from app.envelope import ok
from app.models import (
    Asset,
    AssetTemplate,
    Network,
    Site,
    Task,
    TaskCategory,
    User,
    Warehouse,
    WarehouseKey,
)
from app.schemas import (
    CategoryIn,
    CategoryOut,
    CategoryPatch,
    NetworkIn,
    NetworkOut,
    NetworkPatch,
    SiteIn,
    SiteOut,
    SitePatch,
)

router = APIRouter(prefix="/api/reference", tags=["reference"])

admin_manage = require_access("admin", Level.manage)

KEY_LENGTH = 20


# ---------- what every list shares ----------


def _new_key(name: str, taken: Collection[str], fallback: str) -> str:
    """A key made from the name: lower-case letters, digits and hyphens. `fallback` stands in for a
    name with none of them, and a number is added to a key already taken."""
    plain = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower()
    base = re.sub(r"[^a-z0-9]+", "-", plain).strip("-")[:KEY_LENGTH].strip("-") or fallback
    key, n = base, 1
    while key in taken:
        n += 1
        key = f"{base[:KEY_LENGTH - len(str(n)) - 1].strip('-')}-{n}"
    return key


def _refuse_used_name(name: str, others: Collection[str]) -> None:
    for other in others:
        if other.casefold() == name.casefold():
            raise HTTPException(status.HTTP_409_CONFLICT, f"The name {other} is already used")


def _is_listed(db: Session, column: InstrumentedAttribute, value: str) -> bool:
    """Whether a row of the list has `value`. Call it after flushing what holds the value: a delete
    or rename of the row has then either finished, or waits and finds that use. SQLite waits by
    itself, PostgreSQL for the lock."""
    return db.scalar(select(column).where(column == value).with_for_update(read=True)) is not None


def _check_listed(db: Session, column: InstrumentedAttribute, value: str, thing: str) -> None:
    """422 when no row of the list has `value`. Call it when _is_listed may be."""
    if not _is_listed(db, column, value):
        db.rollback()
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"Unknown {thing}")


def _get_locked(db: Session, model: type, key: Any, thing: str) -> Any:
    """The row, read only once no other request can change it or start to refer to it. The update
    changes nothing: it is what makes SQLite wait, as FOR UPDATE does PostgreSQL."""
    pk = inspect(model).primary_key[0]
    db.execute(update(model).where(pk == key).values({pk.name: pk}))
    row = db.get(model, key, with_for_update=True)
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, f"{thing} not found")
    return row


def _refuse_if_used(db: Session, counts: dict[str, int]) -> None:
    """409 "Used by 3 assets and 1 template", from how many of each thing hold the key.

    Count after flushing the DELETE, which this undoes: a request that is starting to use the row
    has then either finished and is counted, or waits and finds it gone (_check_listed)."""
    used = [f"{n} {thing}{'' if n == 1 else 's'}" for thing, n in counts.items() if n]
    if used:
        db.rollback()
        words = " and ".join(part for part in (", ".join(used[:-1]), used[-1]) if part)
        raise HTTPException(status.HTTP_409_CONFLICT, f"Used by {words}")


def _move(rows: list, row: Any, place: int) -> None:
    """Put `row` at `place` (past the end: last) and number the whole list again."""
    others = [r for r in rows if r is not row]
    others.insert(min(place, len(others)), row)
    for i, r in enumerate(others):
        r.sort = i


# ---------- networks ----------


def _networks(db: Session) -> list[Network]:
    return list(db.scalars(select(Network).order_by(Network.sort, Network.key)))


def _network_out(network: Network) -> dict[str, Any]:
    return NetworkOut.model_validate(network).model_dump()


def _get_network(db: Session, key: str) -> Network:
    network = db.get(Network, key)
    if network is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Network not found")
    return network


@router.get("")
def read_reference(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return ok({
        "networks": [_network_out(n) for n in _networks(db)],
        "sites": [_site_out(s) for s in _sites(db)],
        "categories": [_category_out(c) for c in _categories(db)],
    })


@router.post("/networks", status_code=status.HTTP_201_CREATED)
def create_network(
    body: NetworkIn, admin: User = Depends(admin_manage), db: Session = Depends(get_db)
):
    rows = _networks(db)
    _refuse_used_name(body.name, [n.name for n in rows])
    network = Network(
        key=_new_key(body.name, {n.key for n in rows}, "network"),
        name=body.name,
        colour=body.colour.value,
        classification=body.classification,
        sort=rows[-1].sort + 1 if rows else 0,
    )
    db.add(network)
    after = _network_out(network)
    log_action(
        db, admin.id, "org_create_network", "network", None, {"before": None, "after": after}
    )
    db.commit()
    return ok(after)


@router.patch("/networks/{key}")
def update_network(
    key: str,
    body: NetworkPatch,
    admin: User = Depends(admin_manage),
    db: Session = Depends(get_db),
):
    network = _get_network(db, key)
    changes = body.model_dump(exclude_unset=True, mode="json")
    for field, value in changes.items():
        if value is None:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"{field} cannot be null")
    rows = _networks(db)
    if "name" in changes:
        _refuse_used_name(changes["name"], [n.name for n in rows if n is not network])
    before = _network_out(network)
    if "sort" in changes:
        _move(rows, network, changes.pop("sort"))
    for field, value in changes.items():
        setattr(network, field, value)
    after = _network_out(network)
    if after != before:
        log_action(
            db, admin.id, "org_update_network", "network", None,
            {"before": before, "after": after},
        )
    db.commit()
    return ok(after)


@router.delete("/networks/{key}")
def delete_network(
    key: str, admin: User = Depends(admin_manage), db: Session = Depends(get_db)
):
    network = _get_network(db, key)
    before = _network_out(network)
    db.delete(network)
    db.flush()
    _refuse_if_used(db, {
        "asset": db.scalar(select(func.count(Asset.id)).where(Asset.network == key)),
        "template": db.scalar(
            select(func.count(AssetTemplate.id)).where(AssetTemplate.network == key)
        ),
    })
    log_action(
        db, admin.id, "org_delete_network", "network", None,
        {"before": before, "after": None},
    )
    db.commit()
    return ok()


# ---------- sites, whose names the rooms and keys hold ----------


def _sites(db: Session) -> list[Site]:
    return list(db.scalars(select(Site).order_by(Site.sort, Site.key)))


def _site_out(site: Site) -> dict[str, Any]:
    return SiteOut.model_validate(site).model_dump()


@router.post("/sites", status_code=status.HTTP_201_CREATED)
def create_site(body: SiteIn, admin: User = Depends(admin_manage), db: Session = Depends(get_db)):
    rows = _sites(db)
    _refuse_used_name(body.name, [s.name for s in rows])
    site = Site(
        key=_new_key(body.name, {s.key for s in rows}, "site"),
        name=body.name,
        sort=rows[-1].sort + 1 if rows else 0,
    )
    db.add(site)
    after = _site_out(site)
    log_action(db, admin.id, "org_create_site", "site", None, {"before": None, "after": after})
    db.commit()
    return ok(after)


@router.patch("/sites/{key}")
def update_site(
    key: str, body: SitePatch, admin: User = Depends(admin_manage), db: Session = Depends(get_db)
):
    site = _get_locked(db, Site, key, "Site")
    changes = body.model_dump(exclude_unset=True)
    for field, value in changes.items():
        if value is None:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"{field} cannot be null")
    rows = _sites(db)
    before = _site_out(site)
    if "name" in changes:
        _refuse_used_name(changes["name"], [s.name for s in rows if s is not site])
        site.name = changes["name"]
    if "sort" in changes:
        _move(rows, site, changes["sort"])
    after = _site_out(site)
    if after != before:
        if site.name != before["name"]:
            db.flush()
            for column in (Warehouse.building, WarehouseKey.site):
                db.execute(
                    update(column.class_).where(column == before["name"]).values({column: site.name})
                )
        log_action(
            db, admin.id, "org_update_site", "site", None, {"before": before, "after": after}
        )
    db.commit()
    return ok(after)


@router.delete("/sites/{key}")
def delete_site(key: str, admin: User = Depends(admin_manage), db: Session = Depends(get_db)):
    site = _get_locked(db, Site, key, "Site")
    before = _site_out(site)
    db.delete(site)
    db.flush()
    _refuse_if_used(db, {
        "warehouse": db.scalar(select(func.count(Warehouse.id)).where(Warehouse.building == site.name)),
        "key": db.scalar(select(func.count(WarehouseKey.id)).where(WarehouseKey.site == site.name)),
    })
    log_action(db, admin.id, "org_delete_site", "site", None, {"before": before, "after": None})
    db.commit()
    return ok()


# ---------- task categories ----------


def _drop_unlisted(db: Session, task: Task) -> None:
    """Empty a category that nobody picked, when it is not listed. Call it when _is_listed may be."""
    if not _is_listed(db, TaskCategory.key, task.category):
        task.category = ""


def _categories(db: Session) -> list[TaskCategory]:
    return list(db.scalars(select(TaskCategory).order_by(TaskCategory.sort, TaskCategory.key)))


def _category_out(category: TaskCategory) -> dict[str, Any]:
    return CategoryOut.model_validate(category).model_dump()


@router.post("/categories", status_code=status.HTTP_201_CREATED)
def create_category(
    body: CategoryIn, admin: User = Depends(admin_manage), db: Session = Depends(get_db)
):
    rows = _categories(db)
    _refuse_used_name(body.name, [c.name for c in rows])
    category = TaskCategory(
        key=_new_key(body.name, {c.key for c in rows}, "category"),
        name=body.name,
        sort=rows[-1].sort + 1 if rows else 0,
    )
    db.add(category)
    after = _category_out(category)
    log_action(
        db, admin.id, "org_create_category", "category", None, {"before": None, "after": after}
    )
    db.commit()
    return ok(after)


@router.patch("/categories/{key}")
def update_category(
    key: str,
    body: CategoryPatch,
    admin: User = Depends(admin_manage),
    db: Session = Depends(get_db),
):
    category = _get_locked(db, TaskCategory, key, "Category")
    changes = body.model_dump(exclude_unset=True)
    for field, value in changes.items():
        if value is None:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"{field} cannot be null")
    rows = _categories(db)
    before = _category_out(category)
    if "name" in changes:
        _refuse_used_name(changes["name"], [c.name for c in rows if c is not category])
        category.name = changes["name"]
    if "sort" in changes:
        _move(rows, category, changes["sort"])
    after = _category_out(category)
    if after != before:
        log_action(
            db, admin.id, "org_update_category", "category", None,
            {"before": before, "after": after},
        )
    db.commit()
    return ok(after)


@router.delete("/categories/{key}")
def delete_category(
    key: str, admin: User = Depends(admin_manage), db: Session = Depends(get_db)
):
    category = _get_locked(db, TaskCategory, key, "Category")
    before = _category_out(category)
    db.delete(category)
    db.flush()
    _refuse_if_used(db, {
        "task": db.scalar(select(func.count(Task.id)).where(Task.category == key)),
    })
    log_action(
        db, admin.id, "org_delete_category", "category", None, {"before": before, "after": None}
    )
    db.commit()
    return ok()
