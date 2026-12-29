"""Brings the database to the shape this version needs. A new one is created whole; an older one runs
the migrations it lacks, in order.

Each migration is one transaction that also records its number (app_meta, `schema_version`), so one
that fails leaves nothing behind and runs again at the next start. After changing a model, add a
migration to the end of MIGRATIONS; it must work on SQLite and PostgreSQL. On a database from before
the numbers, the first migration creates every missing table as the models are now, so a later one
must accept a table, column or index that is already there (`_add_columns`, `IF NOT EXISTS`). SQLite
checks no foreign keys while one runs: one that deletes rows or rebuilds a table calls `_broken_links`.
"""

from __future__ import annotations

import json
import logging
import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager

from sqlalchemy import Connection, Engine, inspect, text
from sqlalchemy.exc import OperationalError

from app import models, optional, pack  # noqa: F401 (models: registers its tables)
from app.db import Base

log = logging.getLogger(__name__)

SCHEMA_VERSION = "schema_version"  # the row of app_meta that holds the last migration's number
WAIT_S = 60  # how long a start waits for PostgreSQL to answer
PAUSE_S = 2
LOCK = 7_823_526  # any number: every process that starts SVCLand asks for the same lock
RELABEL_LOCK = LOCK + 1  # relabelling the tickets, which goes on after the start


class StartError(RuntimeError):
    """The database cannot be used. The message is for whoever runs the server."""


# ---------- the first migration: what a SQLite database from before the numbers may lack ----------

_INDEXED_COLUMNS = {
    "assets": [
        ("barcode", "VARCHAR(120) NOT NULL DEFAULT ''"),
        ("rfid_tag", "VARCHAR(120) NOT NULL DEFAULT ''"),
    ],
    "warehouse_keys": [
        ("registry_no", "INTEGER"),
        ("site", "VARCHAR(40) NOT NULL DEFAULT ''"),
    ],
    "ticket_rows": [
        ("location", "VARCHAR(80) NOT NULL DEFAULT ''"),
    ],
    "ticket_batches": [
        ("dataset", "VARCHAR(20) NOT NULL DEFAULT ''"),
    ],
}
_PLAIN_COLUMNS = {
    # the models have foreign keys here, which SQLite cannot add to a table that exists
    "users": [("job_title_id", "INTEGER"), ("profile_id", "INTEGER")],
    "ticket_rows": [
        ("resolved_at", "TIMESTAMP WITH TIME ZONE"),
        ("closed_at", "TIMESTAMP WITH TIME ZONE"),
        ("priority", "VARCHAR(40) NOT NULL DEFAULT ''"),
        ("label_source", "VARCHAR(12) NOT NULL DEFAULT 'rule'"),
        ("team", "VARCHAR(60) NOT NULL DEFAULT ''"),
        ("resolution_notes", "TEXT NOT NULL DEFAULT ''"),
        ("close_code", "VARCHAR(80) NOT NULL DEFAULT ''"),
    ],
}

_NEW_KEYS = """
    CREATE TABLE warehouse_keys_new (
        id INTEGER NOT NULL PRIMARY KEY,
        registry_no INTEGER UNIQUE,
        site VARCHAR(40) NOT NULL DEFAULT '',
        warehouse_id INTEGER REFERENCES warehouses (id) ON DELETE CASCADE,
        label VARCHAR(160) NOT NULL,
        code VARCHAR(80) NOT NULL,
        copies INTEGER NOT NULL,
        notes TEXT NOT NULL,
        created_at DATETIME NOT NULL
    )
"""
_COPY_KEYS = """
    INSERT INTO warehouse_keys_new
        (id, registry_no, site, warehouse_id, label, code, copies, notes, created_at)
    SELECT id, registry_no, site, warehouse_id, label, code, copies, notes, created_at FROM warehouse_keys
"""


def _add_columns(conn: Connection, wanted: dict[str, list[tuple[str, str]]]) -> None:
    for table, columns in wanted.items():
        existing = {c["name"] for c in inspect(conn).get_columns(table)}
        for name, ddl in columns:
            if name not in existing:
                conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {name} {ddl}"))


def _broken_links(conn: Connection, *tables: str) -> set[tuple]:
    """SQLite: the rows of `tables` that point at a row that is not there."""
    return {tuple(row) for table in tables for row in conn.exec_driver_sql(f"PRAGMA foreign_key_check({table})")}


def _allow_keys_without_a_room(conn: Connection) -> None:
    """Rebuild warehouse_keys if its warehouse_id is still required: SQLite cannot change that."""
    columns = {c["name"]: c for c in inspect(conn).get_columns("warehouse_keys")}
    if columns["warehouse_id"]["nullable"]:
        return
    before = _broken_links(conn, "warehouse_keys", "key_issues")
    conn.exec_driver_sql(_NEW_KEYS)
    conn.exec_driver_sql(_COPY_KEYS)
    conn.exec_driver_sql("DROP TABLE warehouse_keys")
    conn.exec_driver_sql("ALTER TABLE warehouse_keys_new RENAME TO warehouse_keys")
    conn.exec_driver_sql("CREATE INDEX ix_warehouse_keys_warehouse_id ON warehouse_keys (warehouse_id)")
    if lost := _broken_links(conn, "warehouse_keys", "key_issues") - before:
        raise ValueError(f"{len(lost)} rows of {', '.join(sorted({row[0] for row in lost}))} would lose their link")


def _email_domains(conn: Connection) -> None:
    """The single allowed_email_domain becomes the list email_domains, unless that is already saved."""
    held = dict(conn.execute(text(
        "SELECT key, value FROM app_settings WHERE key IN ('allowed_email_domain', 'email_domains')")).tuples().all())
    if "allowed_email_domain" in held and "email_domains" not in held:
        conn.execute(text("INSERT INTO app_settings (key, value) VALUES ('email_domains', :value)"),
                     {"value": json.dumps([json.loads(held["allowed_email_domain"])])})
    conn.execute(text("DELETE FROM app_settings WHERE key = 'allowed_email_domain'"))


def _neutral_names(conn: Connection) -> None:
    """Tables, columns and logged actions get the names the models use. Only an installation whose pack
    says what its database called them has any to change (app.pack.earlier_names)."""
    earlier = pack.earlier_names()
    tables = set(inspect(conn).get_table_names())
    for old, new in earlier.get("tables", {}).items():
        if old in tables:
            _rename_table(conn, old, new)
    for (table, old), new in earlier.get("columns", {}).items():
        if table in tables and old in {column["name"] for column in inspect(conn).get_columns(table)}:
            conn.execute(text(f"ALTER TABLE {table} RENAME COLUMN {old} TO {new}"))
    if "audit_logs" in tables:
        for old, new in earlier.get("actions", {}).items():
            conn.execute(text("UPDATE audit_logs SET action = :new WHERE action = :old"), {"new": new, "old": old})


def _rename_table(conn: Connection, old: str, new: str) -> None:
    """With the indexes that are named after it."""
    named_after = {index["name"] for index in inspect(conn).get_indexes(old) if old in index["name"]}
    conn.execute(text(f"ALTER TABLE {old} RENAME TO {new}"))
    for name in named_after:
        conn.execute(text(f"DROP INDEX {name}"))
    for index in Base.metadata.tables[new].indexes:
        if index.name.replace(new, old) in named_after:
            index.create(conn)


def _before_the_numbers(conn: Connection) -> None:
    _neutral_names(conn)  # before the tables: one still under its earlier name would be made a second time
    _create_tables(conn)
    indexed, plain = optional.added_columns()
    indexed = _INDEXED_COLUMNS | indexed
    _add_columns(conn, indexed)
    _add_columns(conn, _PLAIN_COLUMNS | plain)
    _allow_keys_without_a_room(conn)
    columns = [(table, name) for table, added in indexed.items() for name, _ in added]
    for table, column in (*columns, ("ticket_rows", "number"), ("ticket_rows", "opened")):
        conn.execute(text(f"CREATE INDEX IF NOT EXISTS ix_{table}_{column} ON {table} ({column})"))
    # batches from before the column: IMS numbers are walk-up interactions
    conn.execute(text(
        "UPDATE ticket_batches SET dataset = CASE WHEN EXISTS ("
        "SELECT 1 FROM ticket_rows WHERE ticket_rows.batch_id = ticket_batches.id "
        "AND ticket_rows.number LIKE 'IMS%') THEN 'interaction' ELSE 'incident' END "
        "WHERE dataset = ''"
    ))
    # older answers kept the table's name with the number, as in "Incident: INC0012399"
    conn.execute(text(
        "UPDATE survey_results SET ticket = substr(ticket, instr(ticket, ': ') + 2) WHERE instr(ticket, ': ') > 0"
    ))
    _email_domains(conn)


def _readers_of_articles(conn: Connection) -> None:
    """Articles whose knowledge base the pack did not list were open to everyone, and nobody was asked."""
    _add_columns(conn, {"kb_articles": [("staff_only", "BOOLEAN NOT NULL DEFAULT false")]})
    conn.execute(text("UPDATE kb_articles SET staff_only = true WHERE knowledge_base = 'Knowledge base'"))


def _systems_and_people(conn: Connection) -> None:
    """Until now every ticket was taken for ServiceNow's, but for the sample data's."""
    models.TicketPerson.__table__.create(conn, checkfirst=True)
    _add_columns(conn, {"ticket_batches": [("system", "VARCHAR(40) NOT NULL DEFAULT 'servicenow'")]})
    conn.execute(text(
        "UPDATE ticket_batches SET system = 'sample' WHERE filename LIKE 'sample-%' AND CAST(id AS VARCHAR(40)) IN "
        "(SELECT row_key FROM sample_rows WHERE table_name = 'ticket_batches')"
    ))


def _token_versions(conn: Connection) -> None:
    """Everybody at 0, which is also what a sign-in from before this counts as: nobody is signed out."""
    _add_columns(conn, {"users": [("token_version", "INTEGER NOT NULL DEFAULT 0")]})


MIGRATIONS: list[tuple[int, str, Callable[[Connection], None]]] = [
    (1, "databases from before the numbers", _before_the_numbers),
    (2, "who can read the imported articles", _readers_of_articles),
    (3, "the systems tickets come from, and the people in them", _systems_and_people),
    (4, "sign-ins that end with the password", _token_versions),
    (5, "neutral names", _neutral_names),
]


# ---------- running them ----------


def _create_tables(conn: Connection) -> None:
    optional.routers()  # registers the optional modules' tables
    Base.metadata.create_all(conn)


def _version(conn: Connection) -> int | None:
    if not inspect(conn).has_table("app_meta"):
        return None
    held = conn.execute(text("SELECT value FROM app_meta WHERE key = :key"), {"key": SCHEMA_VERSION}).scalar()
    return None if held is None else int(held)


def _record(conn: Connection, number: int) -> None:
    conn.execute(text("DELETE FROM app_meta WHERE key = :key"), {"key": SCHEMA_VERSION})
    conn.execute(text("INSERT INTO app_meta (key, value) VALUES (:key, :value)"),
                 {"key": SCHEMA_VERSION, "value": str(number)})


@contextmanager
def _transaction(engine: Engine) -> Iterator[Connection]:
    """All or nothing, changes to tables included. Python's sqlite3 begins no transaction before
    those, so on SQLite it is begun here; and foreign keys can only be switched outside one."""
    if engine.dialect.name != "sqlite":
        with engine.begin() as conn:
            yield conn
        return
    with engine.connect().execution_options(isolation_level="AUTOCOMMIT") as conn:
        raw = conn.connection.driver_connection
        conn.exec_driver_sql("PRAGMA foreign_keys=OFF")
        try:
            conn.exec_driver_sql("BEGIN IMMEDIATE")
            yield conn
            raw.commit()
        except BaseException:
            raw.rollback()
            raise
        finally:
            conn.exec_driver_sql("PRAGMA foreign_keys=ON")


def _reason(exc: Exception) -> str:
    """The database's own words, without SQLAlchemy's copy of the statement and its values."""
    return str(getattr(exc, "orig", None) or exc).strip() or type(exc).__name__


def _create(engine: Engine) -> int:
    latest = MIGRATIONS[-1][0]
    try:
        with _transaction(engine) as conn:
            _create_tables(conn)
            _record(conn, latest)
    except Exception as exc:
        raise StartError(f"The database could not be created: {_reason(exc)}") from None
    return latest


def run(engine: Engine) -> int:
    """Create the database or run what it lacks, and return its number. One from a later version is
    left as it is. Call it inside `ready`, unless nothing else can be starting."""
    with engine.connect() as conn:
        version = _version(conn)
        tables = set(inspect(conn).get_table_names()) if version is None else set()
    if version is None:
        optional.routers()
        if not tables & set(Base.metadata.tables):
            return _create(engine)
        if engine.dialect.name != "sqlite":
            raise StartError(
                "This database already holds tables with SVCLand's names but not the number of the version "
                "that made them, so it cannot be brought up to date. Give SVCLand an empty database.")
        version = 0
    for number, name, change in MIGRATIONS:
        if number <= version:
            continue
        try:
            with _transaction(engine) as conn:
                if (_version(conn) or 0) < number:  # SQLite has no lock around the start: another may have run it
                    change(conn)
                    _record(conn, number)
        except Exception as exc:
            raise StartError(
                f"Migration {number} ({name}) failed, so SVCLand did not start: {_reason(exc)}. The database is as "
                "it was before this migration. Fix the cause and start again.") from None
        version = number
        log.info("migration %s (%s) is done", number, name)
    return version


def _wait(engine: Engine) -> None:
    """Until the database answers, for up to WAIT_S."""
    url, deadline = engine.url, time.monotonic() + WAIT_S
    where = f"{url.host or url.query.get('host')}:{url.port or 5432}"
    while True:
        try:
            with engine.connect():
                return
        except OperationalError as exc:
            reason = _reason(exc).replace(url.password or "\0", "***")
        if time.monotonic() + PAUSE_S > deadline:
            raise StartError(f"The database at {where} could not be used after {WAIT_S} seconds: {reason}") from None
        log.warning("waiting for the database at %s: %s", where, reason)
        time.sleep(PAUSE_S)


@contextmanager
def one_at_a_time(engine: Engine, lock: int) -> Iterator[None]:
    """PostgreSQL: wait until no other process holds `lock`, and hold it until the block ends."""
    with engine.connect() as conn:  # the lock ends with this transaction, or with the process
        conn.exec_driver_sql("SET LOCAL lock_timeout = 0")
        conn.exec_driver_sql(f"SELECT pg_advisory_xact_lock({lock}, hashtext(coalesce(current_schema(), '')))")
        yield


@contextmanager
def ready(engine: Engine) -> Iterator[None]:
    """The database, reached and up to date. On PostgreSQL no other process gets past this until the
    block ends, so seed inside it."""
    if engine.dialect.name != "postgresql":
        run(engine)
        yield
        return
    _wait(engine)
    with one_at_a_time(engine, LOCK):
        run(engine)
        yield
