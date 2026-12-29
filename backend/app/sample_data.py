"""Sample data for a new installation: added in one transaction, and removed so that nothing of the
organisation's own goes with it. app.sample_content has the rows themselves.

How a row is recognised. Each row added is written down in `sample_rows` by its table and key, never
by its name, so renaming one changes nothing. A key alone is not enough: SQLite gives a deleted row's
key to the next one. So the mark of the row is kept too (MARKS), and a row deleted in the app is
struck off at once. The parts that the database deletes with a row are not, so a part counts only while
the rows it hangs on are recognised themselves.

What removal leaves. A sample row stays while a row of somebody's own points at it: a room at a sample
site, a person's comment on a sample task, a change made by someone who was given a sample person's
account. So does whatever a staying row itself needs. What was edited in a sample row, with its tags,
checklist, milestones and history, goes with it.
"""
from __future__ import annotations

from collections import Counter
from collections.abc import Iterable, Iterator
from datetime import datetime, timezone
from typing import Any, NamedTuple

from fastapi import HTTPException, status
from sqlalchemy import Column, Connection, delete, event, inspect, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app import pack, sample_content
from app.access import MODULES, _modules_off
from app.audit import log_action
from app.db import Base
from app.models import (
    ActionItem,
    AppMeta,
    Asset,
    AssetTemplate,
    ChatQuestion,
    Huddle,
    HuddleItem,
    HuddleMinutes,
    IntakeRequest,
    KeyIssue,
    LeaveEntry,
    Network,
    StorageLoan,
    SampleRow,
    Site,
    StocktakeRecord,
    StocktakeSession,
    SurveyResult,
    Task,
    TaskCollaborator,
    TaskComment,
    TaskDependency,
    TicketBatch,
    User,
    Warehouse,
    WarehouseKey,
)

ADDED = "sample_data"  # the AppMeta row that only one request can insert: WHOLE, or LEFT after a removal
WHOLE, LEFT = "whole", "left"

# Every kind of row written down, with the columns that never change and that a later row with the same
# key would not share: the time it was made or, for a part, the row it is part of and any other whose
# deletion takes it along. Those rows come first. The four without any are only ever deleted through the
# ORM, which strikes them off (_strike_off).
MARKS: dict[type, tuple[str, ...]] = {
    User: ("created_at",), Task: ("created_at",), Asset: ("created_at",), StorageLoan: ("issued_at",),
    WarehouseKey: ("created_at",), KeyIssue: ("issued_at",), StocktakeSession: ("started_at",),
    Huddle: ("created_at",), IntakeRequest: ("created_at",), LeaveEntry: ("created_at",),
    TicketBatch: ("created_at",), ChatQuestion: ("created_at",), SurveyResult: ("taken_at",),
    Site: (), Warehouse: (), Network: (), AssetTemplate: (),
    TaskComment: ("task_id",), TaskCollaborator: ("task_id", "user_id"), TaskDependency: ("task_id", "depends_on_id"),
    HuddleItem: ("huddle_id",), HuddleMinutes: ("huddle_id",), ActionItem: ("huddle_id",),
    StocktakeRecord: ("session_id", "asset_id"),
}
MODELS = {model.__tablename__: model for model in MARKS}
# those that are part of another row and stay with it, by their column that says which
PARTS = {(m.__tablename__, mark[0]) for m, mark in MARKS.items() if mark and mark[0].endswith("_id")}
# what belongs to the row it points at, or was written by the app: no use of that row
NO_USE = frozenset({
    "task_tags", "task_checklist_items", "task_milestones", "ticket_rows", "asset_movements", "notifications",
    "user_overrides",
})
# references by name or key, without a foreign key
BY_VALUE = (
    (Warehouse.building, Site.name), (WarehouseKey.site, Site.name),
    (Asset.network, Network.key), (AssetTemplate.network, Network.key),
)
THINGS = {
    "storage_loans": "loan", "warehouse_keys": "key", "asset_templates": "template", "task_dependencies": "linked task",
    "task_comments": "comment", "task_collaborators": "collaborator", "huddle_items": "agenda item",
    "huddle_minutes": "set of minutes", "org_role_members": "role", "org_roles": "role", "leave_entries": "leave entry",
    "stocktake_sessions": "stocktake", "ticket_batches": "upload", "audit_logs": "change",
}

Ref = tuple[str, str]  # table, key


class Use(NamedTuple):
    by: Ref
    of: Ref
    part: bool  # `by` is a part of `of`


def offered() -> bool:
    return pack.value("SAMPLE_DATA")


def _refuse_unless_offered() -> None:
    if not offered():
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Not Found")


# ---------- the rows written down ----------


def _text(value: Any) -> str:
    if isinstance(value, datetime):  # SQLite gives a time back without its zone, UTC
        value = (value if value.tzinfo else value.replace(tzinfo=timezone.utc)).astimezone(timezone.utc)
        return value.isoformat(timespec="microseconds")
    return str(value)


def _mark(row: Any) -> str:
    return "/".join(_text(getattr(row, column)) for column in MARKS[type(row)])


def _hangs_on(row: Any) -> list[Ref]:
    """The rows whose deletion takes this one along."""
    return [(fk.column.table.name, str(getattr(row, column)))
            for column in MARKS[type(row)] for fk in row.__table__.c[column].foreign_keys]


def _ref(row: Any) -> Ref:
    return row.__tablename__, str(inspect(row).identity[0])


def _strike_off(_mapper: Any, connection: Connection, row: Any) -> None:
    if offered():
        table, key = _ref(row)
        connection.execute(delete(SampleRow).where(SampleRow.table == table, SampleRow.key == key))


for _model in MARKS:
    event.listen(_model, "after_delete", _strike_off)


def _rows(db: Session, lock: bool = False) -> dict[Ref, Any]:
    """The sample rows still there. Locked, no other request can start to use one meanwhile."""
    noted: dict[str, dict[str, str]] = {}
    for note in db.scalars(select(SampleRow)):
        noted.setdefault(note.table, {})[note.key] = note.mark
    found: dict[Ref, Any] = {}
    for table, model in MODELS.items():  # a part after what it hangs on
        if not (marks := noted.get(table)):
            continue
        pk = inspect(model).primary_key[0]
        stmt = select(model).where(pk.in_([pk.type.python_type(key) for key in marks])).order_by(pk)
        if lock:
            stmt = stmt.with_for_update(of=model)
        for row in db.scalars(stmt.execution_options(populate_existing=True)):
            if marks[_ref(row)[1]] == _mark(row) and all(ref in found for ref in _hangs_on(row)):
                found[_ref(row)] = row
    return found


# ---------- what stays ----------


def _references() -> Iterator[tuple[Column, Column]]:
    """Every column that can point at a kind of row written down, and the column it points at."""
    for table in Base.metadata.tables.values():
        if table.name not in NO_USE:
            yield from ((fk.parent, fk.column) for fk in table.foreign_keys if fk.column.table.name in MODELS)
    yield from ((a.property.columns[0], b.property.columns[0]) for a, b in BY_VALUE)


def _uses(db: Session, rows: dict[Ref, Any]) -> list[Use]:
    uses = []
    for column, target in _references():
        # by attribute: the values as they are now
        held = {getattr(row, target.key): ref for ref, row in rows.items() if ref[0] == target.table.name}
        if not held:
            continue
        table = column.table
        part = (table.name, column.name) in PARTS
        for *key, value in db.execute(select(*table.primary_key.columns, column).where(column.in_(held))):
            uses.append(Use((table.name, "/".join(map(str, key))), held[value], part))
    return uses


def _staying(db: Session, rows: dict[Ref, Any]) -> dict[Ref, str]:
    """Which of the sample rows stay, and why; a part that stays with its row has no reason."""
    uses = _uses(db, rows)
    owners = {
        ref: row.owner.full_name for ref, row in rows.items()
        if isinstance(row, Task) and ("users", str(row.owner_id)) not in rows
    }
    staying = set(owners)
    grew = True
    while grew:
        before = len(staying)
        for use in uses:
            if use.by not in rows or use.by in staying:
                staying.add(use.of)
            elif use.part and use.of in staying:
                staying.add(use.by)
        grew = len(staying) > before
    why = {}
    for ref in staying:
        by = {use.by for use in uses if use.of == ref and (use.by not in rows or use.by in staying)
              and not (use.part and use.by in rows)}
        reasons = [f"Now {owners[ref]}'s"] if ref in owners else []
        if by:
            reasons.append(f"Used by {_counted(table for table, _ in by)}")
        why[ref] = ". ".join(reasons)
    return why


def _thing(table: str) -> str:
    return THINGS.get(table) or table.removesuffix("s").replace("_", " ")


def _counted(tables: Iterable[str]) -> str:
    """"1 warehouse, 2 keys"."""
    counts = Counter(map(_thing, tables))
    return ", ".join(f"{n} {thing}{'' if n == 1 else 's'}" for thing, n in sorted(counts.items()))


def _name(row: Any) -> str:
    for column in ("full_name", "title", "name", "label", "inventory_number", "filename", "summary"):
        if hasattr(row, column):
            return getattr(row, column)
    return ""


def status_of(db: Session) -> dict[str, Any]:
    """Whether the sample data is offered and there, and what a removal would leave, or left."""
    marker = db.scalar(select(AppMeta.value).where(AppMeta.key == ADDED)) if offered() else None
    rows = _rows(db) if marker else {}
    why = _staying(db, rows)
    return {
        "offered": offered(),
        "added": marker == WHOLE or bool(rows),
        "removed": marker == LEFT and bool(rows),
        "stays": [
            {"name": _name(rows[ref]), "kind": _thing(ref[0]), "why": why[ref]} for ref in sorted(why) if why[ref]
        ],
    }


# ---------- adding and removing ----------


def _claim(db: Session) -> None:
    """Of two requests at once, the second waits here and is refused."""
    again = update(AppMeta).where(AppMeta.key == ADDED, AppMeta.value == LEFT).values(value=WHOLE)
    if db.execute(again).rowcount and not _rows(db):
        db.execute(delete(SampleRow))
        return
    db.rollback()
    db.add(AppMeta(key=ADDED, value=WHOLE))
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, "The sample data is already there")


def add(db: Session, admin: User) -> None:
    """Straight into the tables: no route, notification, webhook or AI is involved."""
    _refuse_unless_offered()
    _claim(db)
    try:
        rows = sample_content.build(db, frozenset(MODULES) - _modules_off(db))
        db.flush()
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status.HTTP_409_CONFLICT, "Something of yours already has the name of a sample entry. Rename it first."
        )
    for row in rows:
        table, key = _ref(row)
        db.add(SampleRow(table=table, key=key, mark=_mark(row)))
    log_action(db, admin.id, "sample_data_add", "setting")
    db.commit()


def remove(db: Session, admin: User) -> None:
    _refuse_unless_offered()
    # a write first: on SQLite nobody else can write from here on; PostgreSQL locks the rows below
    if not db.execute(update(AppMeta).where(AppMeta.key == ADDED).values(value=LEFT)).rowcount:
        db.rollback()
        raise HTTPException(status.HTTP_404_NOT_FOUND, "There is no sample data")
    rows = _rows(db, lock=True)
    why = _staying(db, rows)
    going: dict[str, list[Any]] = {}
    for ref, row in rows.items():
        if ref not in why:
            going.setdefault(ref[0], []).append(inspect(row).identity[0])
    for table in reversed(Base.metadata.sorted_tables):
        if table.name in going:
            pk = inspect(MODELS[table.name]).primary_key[0]
            db.execute(delete(MODELS[table.name]).where(pk.in_(going[table.name])))
    for note in db.scalars(select(SampleRow)):
        if (note.table, note.key) not in why:
            db.delete(note)
    if not why:
        db.execute(delete(AppMeta).where(AppMeta.key == ADDED))
    log_action(db, admin.id, "sample_data_remove", "setting")
    db.commit()
    db.expire_all()
