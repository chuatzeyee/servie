#!/usr/bin/env python3
"""Writes supabase/migrations/0005_seed.sql: servie.seed_organisation(), which gives a new
organisation the rows that a new self-hosted installation starts with. They are not written down
again here: the self-hosted server is started on an empty database and its rows are read.

    emit_seed.py [--check]
"""

from __future__ import annotations

import public_app
from output import emit

from sqlalchemy import select

import app.db as db_module
from app import migrations
from app.db import Base, make_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

OUT = public_app.HOSTED / "supabase/migrations/0005_seed.sql"
HEAD = """-- Servie, migration 0005: what a new organisation starts with.
-- Written by hosted/tools/emit_seed.py from what a new self-hosted installation starts with.

create function servie.seed_organisation() returns void
language plpgsql
set search_path = ''
as $servie$
begin
  -- Into the organisation of this transaction, which org_id takes by default.
"""
TAIL = """end
$servie$;
"""
PROFILE_ID = "(select p.id from servie.access_profiles p where p.org_id = servie.current_org() and p.name = {})"


def fresh_rows() -> dict[str, list[dict]]:
    engine = make_engine("sqlite://", poolclass=StaticPool)
    migrations.run(engine)
    db_module.engine, db_module.SessionLocal = engine, sessionmaker(bind=engine, expire_on_commit=False)
    from app.main import _seed

    _seed()
    with engine.connect() as conn:
        tables = Base.metadata.sorted_tables
        found = {t.name: [dict(r._mapping) for r in conn.execute(select(t).order_by(*t.primary_key.columns))] for t in tables}
    # the hosted schema has its own history (servie.migrations)
    found["app_meta"] = [r for r in found["app_meta"] if r["key"] != "schema_version"]
    return {name: rows for name, rows in found.items() if rows}


def literal(value) -> str:
    if value is None:
        return "null"
    if isinstance(value, bool):
        return str(value).lower()
    return str(value) if isinstance(value, (int, float)) else "'" + str(value).replace("'", "''") + "'"


def insert(name: str, rows: list[dict], profiles: dict[int, str]) -> str:
    table = Base.metadata.tables[name]
    own_id = table.autoincrement_column if table.autoincrement_column is not None else None
    columns = [c for c in table.columns if c is not own_id or c.foreign_keys]
    for column in columns:
        if column.foreign_keys and column.name != "profile_id":
            raise ValueError(f"{table.name}.{column.name} would point at a row whose number is not known")

    def value(row: dict, column) -> str:
        held = row[column.key]
        if column.name == "profile_id":
            return PROFILE_ID.format(literal(profiles[held]))
        if name == "app_settings" and row["key"] == "default_profile_id" and column.name == "value":
            return PROFILE_ID.format(literal(profiles[int(held)])) + "::text"
        return literal(held)

    lines = ",\n".join("    (" + ", ".join(value(row, c) for c in columns) + ")" for row in rows)
    return f"  insert into servie.{name} ({', '.join(c.name for c in columns)}) values\n{lines};\n"


def migration() -> str:
    rows = fresh_rows()
    profiles = {row["id"]: row["name"] for row in rows["access_profiles"]}
    order = sorted(rows, key=lambda n: (n != "access_profiles", n))
    return HEAD + "\n".join(insert(n, rows[n], profiles) for n in order) + TAIL


if __name__ == "__main__":
    emit({OUT: migration()})
