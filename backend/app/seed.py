"""The pack's rows, put into a database once ever. After that the app edits them, so a later start
must not bring back what was renamed or deleted. Each seeding is recorded in the same transaction as
its rows: one that fails runs again in full."""

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.models import AppMeta, Network, Site, Task, TaskCategory, Warehouse, WarehouseKey
from app.pack import value as pack_value
from app.routes.reference import _new_key

WAREHOUSES_SEEDED = "warehouses_seeded"
NETWORKS_SEEDED = "networks_seeded"
KEY_REGISTRY_SEEDED = "key_registry_seeded"
SITES_SEEDED = "sites_seeded"
CATEGORIES_SEEDED = "categories_seeded"


def seed_warehouses(db: Session) -> None:
    if db.get(AppMeta, WAREHOUSES_SEEDED) is not None:
        return
    existing = set(db.scalars(select(Warehouse.name)).all())
    for name, building, room, note in pack_value("WAREHOUSES"):
        if name not in existing:
            db.add(Warehouse(name=name, building=building, room=room, note=note))
    db.add(AppMeta(key=WAREHOUSES_SEEDED, value="1"))
    db.commit()


def seed_networks(db: Session) -> None:
    if db.get(AppMeta, NETWORKS_SEEDED) is not None:
        return
    db.add_all(
        Network(key=key, name=name, colour=colour, classification=classification, sort=i)
        for i, (key, name, colour, classification) in enumerate(pack_value("NETWORKS"))
    )
    db.add(AppMeta(key=NETWORKS_SEEDED, value="1"))
    db.commit()


def seed_key_registry(db: Session) -> None:
    if db.get(AppMeta, KEY_REGISTRY_SEEDED) is not None:
        return
    registry = pack_value("KEY_REGISTRY")
    existing = set(
        db.scalars(
            select(WarehouseKey.registry_no).where(WarehouseKey.registry_no.is_not(None))
        ).all()
    )
    for no, label, site in registry:
        if no not in existing:
            db.add(WarehouseKey(registry_no=no, warehouse_id=None, label=label, site=site))
    # backfill sites on registry rows created before the site column existed
    for key in db.scalars(
        select(WarehouseKey).where(WarehouseKey.registry_no.is_not(None), WarehouseKey.site == "")
    ).all():
        match = next((s for n, _, s in registry if n == key.registry_no), "")
        if match:
            key.site = match
    db.add(AppMeta(key=KEY_REGISTRY_SEEDED, value="1"))
    db.commit()


def seed_sites(db: Session) -> None:
    """The pack's sites, then every other one that a room or key is at. Names that differ only in
    capitals or spaces are one site, and the rows take its spelling."""
    if db.get(AppMeta, SITES_SEEDED) is not None:
        return
    keys = {name: key for key, name in pack_value("SITES")}
    names = {name.casefold(): name for name in keys}
    for column in (Warehouse.building, WarehouseKey.site):
        for held in db.scalars(select(column).distinct().order_by(column)).all():
            tidy = " ".join(held.split())
            if not tidy:
                continue
            name = names.setdefault(tidy.casefold(), tidy)
            if name not in keys:
                keys[name] = _new_key(name, keys.values(), "site")
            if name != held:
                db.execute(update(column.class_).where(column == held).values({column: name}))
    db.add_all(Site(key=key, name=name, sort=i) for i, (name, key) in enumerate(keys.items()))
    db.add(AppMeta(key=SITES_SEEDED, value="1"))
    db.commit()


def seed_categories(db: Session) -> None:
    """The pack's categories, then every other one that a task has, named by its key."""
    if db.get(AppMeta, CATEGORIES_SEEDED) is not None:
        return
    names = dict(pack_value("TASK_CATEGORIES"))
    for held in db.scalars(select(Task.category).distinct().order_by(Task.category)).all():
        if held and held not in names:
            used = {name.casefold() for name in names.values()}
            names[held] = f"{held} 2" if held.casefold() in used else held
    db.add_all(TaskCategory(key=key, name=name, sort=i) for i, (key, name) in enumerate(names.items()))
    db.add(AppMeta(key=CATEGORIES_SEEDED, value="1"))
    db.commit()
