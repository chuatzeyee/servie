"""app.migrations: a new database is created whole, an older one runs what it lacks, and a failure
leaves nothing half changed and nothing serving."""

import json
import sqlite3
import sys
import threading
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import inspect, text
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import sessionmaker

import app.db as db_module
from app import migrations
from app.app_settings import get_setting
from app.db import Base, make_engine
from app.main import create_app
from app.migrations import MIGRATIONS, StartError, run
from app.models import AppMeta, AppSetting, User
from tests.conftest import POSTGRES, make_user

LATEST = MIGRATIONS[-1][0]
sqlite_only = pytest.mark.skipif(bool(POSTGRES), reason="only SQLite databases predate the numbers")
postgres_only = pytest.mark.skipif(not POSTGRES, reason="needs TEST_DATABASE_URL")

# the parts of an early database that the first migration changes
OLD_TABLES = """
    CREATE TABLE users (id INTEGER PRIMARY KEY, email VARCHAR(255) NOT NULL);
    CREATE TABLE app_settings (key VARCHAR(60) PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE warehouses (id INTEGER PRIMARY KEY, name VARCHAR(120) NOT NULL,
        building VARCHAR(40) NOT NULL, room VARCHAR(60) NOT NULL, note VARCHAR(300) NOT NULL);
    CREATE TABLE warehouse_keys (id INTEGER PRIMARY KEY,
        warehouse_id INTEGER NOT NULL REFERENCES warehouses (id) ON DELETE CASCADE,
        label VARCHAR(160) NOT NULL, code VARCHAR(80) NOT NULL,
        copies INTEGER NOT NULL, notes TEXT NOT NULL, created_at DATETIME NOT NULL);
    CREATE TABLE key_issues (id INTEGER PRIMARY KEY,
        key_id INTEGER NOT NULL REFERENCES warehouse_keys (id) ON DELETE CASCADE,
        holder VARCHAR(200) NOT NULL);
    CREATE TABLE ticket_batches (id INTEGER PRIMARY KEY, filename VARCHAR(255) NOT NULL);
    CREATE TABLE ticket_rows (id INTEGER PRIMARY KEY, batch_id INTEGER,
        number VARCHAR(40) NOT NULL DEFAULT '', opened DATETIME);
    CREATE TABLE survey_results (id INTEGER PRIMARY KEY, ticket VARCHAR(40) NOT NULL);
    INSERT INTO users VALUES (1, 'ana@example.com');
    INSERT INTO app_settings VALUES ('allowed_email_domain', '"old.example.com"');
    INSERT INTO warehouses VALUES (1, 'W1', 'B', 'R', '');
    INSERT INTO warehouse_keys VALUES (1, 1, 'Door', 'K1', 1, '', '2026-01-01');
    INSERT INTO key_issues VALUES (1, 1, 'Ana');
    INSERT INTO ticket_batches VALUES (1, 'a.csv'), (2, 'b.csv');
    INSERT INTO ticket_rows VALUES (1, 1, 'INC1', NULL), (2, 2, 'IMS1', NULL);
    INSERT INTO survey_results VALUES (1, 'Incident: INC1'), (2, 'INC2');
"""


@pytest.fixture()
def old(tmp_path):
    path = tmp_path / "old.db"
    raw = sqlite3.connect(path)
    raw.executescript(OLD_TABLES)
    raw.close()
    eng = make_engine(f"sqlite:///{path}")
    yield eng
    eng.dispose()


def dump(engine) -> list[str]:
    raw = engine.raw_connection()
    try:
        return list(raw.driver_connection.iterdump())
    finally:
        raw.close()


def rows(engine, sql: str) -> list[tuple]:
    with engine.connect() as conn:
        return [tuple(r) for r in conn.execute(text(sql))]


def shape(engine, tables) -> dict:
    """The tables' columns, and what is unique in them."""
    found = inspect(engine)
    return {
        table: (
            {c["name"]: (c["nullable"], bool(c["primary_key"])) for c in found.get_columns(table)},
            {tuple(u["column_names"]) for u in (*found.get_unique_constraints(table), *found.get_indexes(table))
             if u.get("unique", True)},
        )
        for table in tables if found.has_table(table)
    }


def version(engine) -> str:
    return rows(engine, "SELECT value FROM app_meta WHERE key = 'schema_version'")[0][0]


def add_migration(monkeypatch, *changes):
    more = [(LATEST + i, f"change {i}", change) for i, change in enumerate(changes, start=1)]
    monkeypatch.setattr(migrations, "MIGRATIONS", [*MIGRATIONS, *more])


def start(engine, monkeypatch):
    monkeypatch.setattr(db_module, "engine", engine)
    monkeypatch.setattr(db_module, "SessionLocal", sessionmaker(bind=engine, expire_on_commit=False))
    monkeypatch.setattr("app.main._start_warm_ups", lambda: None)
    monkeypatch.setattr(sys, "tracebacklimit", 1000, raising=False)  # put back afterwards
    return TestClient(create_app())


# ---------- any database ----------


def test_the_numbers_go_up_by_one():
    assert [number for number, _, _ in MIGRATIONS] == list(range(1, LATEST + 1))


def test_an_up_to_date_database_is_only_asked_its_number(engine, monkeypatch):
    from sqlalchemy import event

    monkeypatch.setattr(Base.metadata, "create_all", None)
    asked = []
    event.listen(engine, "before_cursor_execute", lambda c, cur, sql, *a: asked.append(sql))
    assert run(engine) == LATEST
    assert len(asked) == 2 and all("app_meta" in sql or "pg_catalog" in sql for sql in asked), asked


def test_only_what_a_database_lacks_runs(engine, monkeypatch):
    ran = []
    add_migration(monkeypatch, lambda conn: ran.append(1), lambda conn: ran.append(2))
    assert run(engine) == LATEST + 2
    assert run(engine) == LATEST + 2
    assert ran == [1, 2] and version(engine) == str(LATEST + 2)


def test_a_failed_migration_leaves_nothing_and_carries_on_next_time(engine, monkeypatch):
    broken = [True]

    def second(conn):
        conn.execute(text("CREATE TABLE half_done (id INTEGER PRIMARY KEY)"))
        conn.execute(text("INSERT INTO app_settings (key, value) VALUES ('banner', '\"half\"')"))
        conn.execute(text("ALTER TABLE teams ADD COLUMN half INTEGER"))
        if broken[0]:
            raise ValueError("no room left")

    def first(conn):
        conn.execute(text("CREATE TABLE done_first (id INTEGER PRIMARY KEY)"))

    add_migration(monkeypatch, first, second)
    try:
        with pytest.raises(StartError, match=rf"^Migration {LATEST + 2} \(change 2\) failed.*no room left"):
            run(engine)
        assert version(engine) == str(LATEST + 1)
        assert inspect(engine).has_table("done_first") and not inspect(engine).has_table("half_done")
        assert "half" not in {c["name"] for c in inspect(engine).get_columns("teams")}
        assert rows(engine, "SELECT key FROM app_settings WHERE key = 'banner'") == []

        broken[0] = False
        assert run(engine) == LATEST + 2
        assert inspect(engine).has_table("half_done")
    finally:
        with engine.begin() as conn:  # PostgreSQL's schema serves the next test too
            for ddl in ("DROP TABLE IF EXISTS half_done", "DROP TABLE IF EXISTS done_first"):
                conn.execute(text(ddl))
        if "half" in {c["name"] for c in inspect(engine).get_columns("teams")}:
            with engine.begin() as conn:
                conn.execute(text("ALTER TABLE teams DROP COLUMN half"))


def test_a_failed_migration_stops_the_start_with_a_plain_message(engine, monkeypatch, caplog):
    def broken(conn):
        raise ValueError("no room left")

    add_migration(monkeypatch, broken)
    with pytest.raises(StartError) as stopped, start(engine, monkeypatch):
        pytest.fail("it served")
    assert f"Migration {LATEST + 1} (change 1) failed" in str(stopped.value)
    assert rows(engine, "SELECT key FROM app_meta WHERE key = 'networks_seeded'") == []
    assert sys.tracebacklimit == 0  # the server prints the message without a page of code


def test_a_database_from_a_later_version_is_left_alone(engine):
    with engine.begin() as conn:
        conn.execute(text("UPDATE app_meta SET value = '999' WHERE key = 'schema_version'"))
    assert run(engine) == 999
    assert version(engine) == "999"


@sqlite_only
def test_a_changed_model_has_a_migration(tmp_path, engine):
    """schema_1.sql is what version 1 made, and never changes: later migrations must bring it to the
    models as they are now."""
    path = tmp_path / "first.db"
    raw = sqlite3.connect(path)
    raw.executescript(Path(__file__).with_name("schema_1.sql").read_text("utf-8"))
    raw.execute("INSERT INTO app_meta VALUES ('schema_version', '1')")
    raw.commit()
    raw.close()
    first = make_engine(f"sqlite:///{path}")
    run(first)
    shared = [m.local_table.name for m in Base.registry.mappers if m.class_.__module__ == User.__module__]
    assert shape(first, shared) == shape(engine, shared), "add a migration to app/migrations.py"
    first.dispose()


def test_articles_imported_before_the_choice_are_for_staff_who_see_tickets(engine):
    """Those of a knowledge base with a name of its own were chosen by the pack, and stay as they were."""
    with engine.begin() as conn:
        conn.execute(text("ALTER TABLE kb_articles DROP COLUMN staff_only"))
        conn.execute(text("UPDATE app_meta SET value = '1' WHERE key = 'schema_version'"))
        for number, name in (("KB1", "Knowledge base"), ("KB2", "Help articles")):
            conn.execute(text("INSERT INTO kb_articles (number, title, knowledge_base, body, has_images) "
                              "VALUES (:number, '', :name, '', false)"), {"number": number, "name": name})
    assert run(engine) == LATEST
    held = rows(engine, "SELECT number, staff_only FROM kb_articles ORDER BY number")
    assert [(number, bool(flag)) for number, flag in held] == [("KB1", True), ("KB2", False)]


# ---------- SQLite: new, and from before the numbers ----------


@sqlite_only
def test_a_new_database_is_created_whole_and_numbered(tmp_path, monkeypatch):
    eng = make_engine(f"sqlite:///{tmp_path / 'new.db'}")
    monkeypatch.setattr(migrations, "MIGRATIONS", [(n, name, None) for n, name, _ in MIGRATIONS])  # none may run
    assert run(eng) == LATEST
    assert {*Base.metadata.tables} <= {*inspect(eng).get_table_names()}
    assert version(eng) == str(LATEST)
    eng.dispose()


@sqlite_only
def test_a_creation_that_fails_leaves_nothing(tmp_path, monkeypatch):
    eng = make_engine(f"sqlite:///{tmp_path / 'new.db'}")
    real = migrations._record

    def broken(conn, number):
        raise ValueError("no room left")

    monkeypatch.setattr(migrations, "_record", broken)
    with pytest.raises(StartError, match="could not be created.*no room left"):
        run(eng)
    assert inspect(eng).get_table_names() == []
    monkeypatch.setattr(migrations, "_record", real)
    assert run(eng) == LATEST
    eng.dispose()


@sqlite_only
def test_an_old_database_is_brought_up_to_date_once(old):
    assert run(old) == LATEST
    after = dump(old)
    assert run(old) == LATEST
    assert dump(old) == after

    schema = inspect(old)
    assert {*Base.metadata.tables} <= {*schema.get_table_names()}
    columns = {c["name"] for c in schema.get_columns("ticket_rows")}
    assert {"resolved_at", "closed_at", "priority", "label_source", "team", "location"} <= columns
    assert {"ix_ticket_rows_number", "ix_ticket_rows_opened", "ix_ticket_rows_location"} <= {
        i["name"] for i in schema.get_indexes("ticket_rows")}
    assert rows(old, "SELECT label_source, priority, team FROM ticket_rows") == [("rule", "", "")] * 2
    assert rows(old, "SELECT dataset FROM ticket_batches ORDER BY id") == [("incident",), ("interaction",)]
    assert rows(old, "SELECT ticket FROM survey_results ORDER BY id") == [("INC1",), ("INC2",)]
    assert rows(old, "SELECT email, job_title_id FROM users") == [("ana@example.com", None)]


@sqlite_only
def test_keys_keep_their_history_when_their_table_is_rebuilt(old):
    run(old)
    assert rows(old, "SELECT id, warehouse_id, label, site, registry_no FROM warehouse_keys") == [(1, 1, "Door", "", None)]
    assert rows(old, "SELECT key_id, holder FROM key_issues") == [(1, "Ana")]
    room = next(c for c in inspect(old).get_columns("warehouse_keys") if c["name"] == "warehouse_id")
    assert room["nullable"]
    assert {"ix_warehouse_keys_registry_no", "ix_warehouse_keys_site", "ix_warehouse_keys_warehouse_id"} <= {
        i["name"] for i in inspect(old).get_indexes("warehouse_keys")}
    assert rows(old, "PRAGMA foreign_keys") == [(1,)]  # on again for whoever gets the connection next


@sqlite_only
def test_a_rebuild_that_would_lose_a_link_is_undone(old, monkeypatch):
    before = dump(old)
    monkeypatch.setattr(
        migrations, "_COPY_KEYS", migrations._COPY_KEYS.replace("FROM warehouse_keys", "FROM warehouse_keys WHERE id > 1"))
    with pytest.raises(StartError, match="Migration 1 .*key_issues"):
        run(old)
    assert dump(old) == before
    assert rows(old, "PRAGMA foreign_keys") == [(1,)]


@sqlite_only
def test_a_link_that_was_already_broken_does_not_stop_the_start(old):
    raw = old.raw_connection()
    raw.execute("PRAGMA foreign_keys=OFF")
    raw.execute("INSERT INTO key_issues VALUES (2, 77, 'Ben')")
    raw.commit()
    raw.execute("PRAGMA foreign_keys=ON")
    raw.close()
    assert run(old) == LATEST
    assert rows(old, "SELECT count(*) FROM key_issues") == [(2,)]


@sqlite_only
def test_a_failure_halfway_through_the_first_migration_leaves_the_old_database(old, monkeypatch):
    before = dump(old)

    def broken(conn):
        raise ValueError("no room left")

    monkeypatch.setattr(migrations, "_email_domains", broken)
    with pytest.raises(StartError, match="Migration 1 "):
        run(old)
    assert dump(old) == before
    monkeypatch.undo()
    assert run(old) == LATEST


@sqlite_only
@pytest.mark.parametrize("saved, kept", [(None, ["old.example.com"]), (["new.example.com"], ["new.example.com"]), ([], [])])
def test_the_single_email_domain_becomes_the_list(old, saved, kept):
    if saved is not None:
        with old.begin() as conn:
            conn.execute(text("INSERT INTO app_settings VALUES ('email_domains', :v)"), {"v": json.dumps(saved)})
    run(old)
    with sessionmaker(bind=old)() as db:
        assert get_setting(db, "email_domains") == kept
        assert db.get(AppSetting, "allowed_email_domain") is None


@sqlite_only
def test_a_file_database_is_ready_to_serve(old, monkeypatch):
    with old.begin() as conn:
        for table in ("ticket_rows", "ticket_batches", "users"):  # which have more columns than these in life
            conn.execute(text(f"DROP TABLE {table}"))
    with start(old, monkeypatch) as client:
        assert client.get("/api/health").status_code == 200
    assert version(old) == str(LATEST)
    assert ("B",) in rows(old, "SELECT name FROM sites")  # the seeding came after the migrations


# ---------- the address, and waiting for the database ----------


@pytest.mark.parametrize("scheme", ["postgres", "postgresql", "postgresql+psycopg", "postgresql+psycopg2"])
def test_every_usual_postgresql_address_is_accepted(scheme):
    pytest.importorskip("psycopg")
    eng = make_engine(f"{scheme}://ana:s3cret%40word@db.example.com:5433/svcland")
    assert (eng.dialect.name, eng.driver) == ("postgresql", "psycopg")
    assert (eng.url.host, eng.url.port, eng.url.password) == ("db.example.com", 5433, "s3cret@word")


@pytest.mark.parametrize("address", [
    "postgresql://ana:s3@cret@db.example.com/svcland", "postgresql://ana:s3@cr:et@db.example.com/svcland",
    "postgresql://ana:s3@cret#x/y@db.example.com/svcland", "postgres://ana:s3@cr?et@db.example.com:1/svcland",
    "postgresql:///svcland?host=s3%40cret.example.com",
    "postgresql://ana:pw@db.example.com/svcland?host=s3%40cret.example.com",
    "postgresql://ana:pw@s3%40cret.example.com/svcland", "s3cret", "", "postgresql://ana:s3cret@/svcland", "mysql://ana:s3cret@db.example.com/svcland",
])
def test_an_address_that_cannot_be_read_is_refused_without_showing_it(address):
    with pytest.raises(ValueError, match="DATABASE_URL") as refused:
        make_engine(address)
    assert "cr" not in str(refused.value).replace("percent-encoded", "") and refused.value.__suppress_context__


class Unready:
    """An engine whose database answers after `failures` tries. Time passes only when it is slept."""

    def __init__(self, monkeypatch, failures, reason="connection refused"):
        self.dialect = type("Dialect", (), {"name": "postgresql"})
        self.url = make_url("postgresql+psycopg://ana:s3cret@db.example.com:5433/svcland")
        self.failures, self.now, self.reason = failures, 0.0, reason
        monkeypatch.setattr(migrations.time, "monotonic", lambda: self.now)
        monkeypatch.setattr(migrations.time, "sleep", self.sleep)

    def sleep(self, seconds):
        self.now += seconds

    def connect(self):
        if self.failures > 0:
            self.failures -= 1
            raise OperationalError("connect", {}, Exception(self.reason))
        return threading.Lock()  # anything that `with` accepts


def make_url(address):
    from sqlalchemy.engine import make_url as made

    return made(address)


def test_it_waits_for_a_database_that_is_starting(monkeypatch):
    engine = Unready(monkeypatch, failures=20)
    migrations._wait(engine)
    assert 0 < engine.now < 60


def test_it_gives_up_after_a_minute_without_showing_the_password(monkeypatch):
    engine = Unready(monkeypatch, failures=10_000, reason="refused ana:s3cret")
    with pytest.raises(StartError) as stopped:
        migrations._wait(engine)
    assert 50 <= engine.now <= 60
    message = str(stopped.value)
    assert "db.example.com:5433" in message and "60 seconds" in message and "s3cret" not in message
    assert stopped.value.__suppress_context__


# ---------- PostgreSQL ----------


@pytest.fixture()
def empty(engine):
    """A PostgreSQL schema of its own with nothing in it."""
    name = f"{engine.url.query['options'].split('=')[1]}_empty"
    with engine.begin() as conn:
        conn.exec_driver_sql(f"DROP SCHEMA IF EXISTS {name} CASCADE")
        conn.exec_driver_sql(f"CREATE SCHEMA {name}")
    eng = make_engine(engine.url.set(query={"options": f"-csearch_path={name}"}).render_as_string(False))
    yield eng
    eng.dispose()
    with engine.begin() as conn:
        conn.exec_driver_sql(f"DROP SCHEMA {name} CASCADE")


@postgres_only
def test_two_processes_starting_together_create_and_seed_once(empty, monkeypatch):
    """Two apps, each with connections of its own."""
    other = make_engine(empty.url.render_as_string(False))
    created, real = [], migrations._create
    monkeypatch.setattr(migrations, "_create", lambda eng: (created.append(1), time.sleep(0.5), real(eng)))
    failed, seeded = [], []

    def boot(eng):
        try:
            with migrations.ready(eng), sessionmaker(bind=eng)() as db:
                if db.get(AppMeta, "seeded") is None:
                    time.sleep(0.3)
                    db.add(AppMeta(key="seeded", value="1"))
                    db.commit()
                    seeded.append(1)
        except Exception as exc:
            failed.append(exc)

    threads = [threading.Thread(target=boot, args=(eng,)) for eng in (empty, other)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(30)
    other.dispose()
    assert (failed, created, seeded) == ([], [1], [1])


@postgres_only
def test_a_postgresql_database_without_a_number_is_refused(empty):
    with empty.begin() as conn:
        conn.exec_driver_sql("CREATE TABLE users (id SERIAL PRIMARY KEY)")
    with pytest.raises(StartError, match="empty database"):
        run(empty)
    assert inspect(empty).get_table_names() == ["users"]


@postgres_only
def test_other_tables_in_a_postgresql_database_are_no_reason_to_refuse(empty):
    with empty.begin() as conn:
        conn.exec_driver_sql("CREATE TABLE spatial_ref_sys (id SERIAL PRIMARY KEY)")
    assert run(empty) == LATEST


@postgres_only
def test_times_come_back_as_sqlite_gives_them(engine, db_session):
    """Naive and in UTC, whatever zone the server is set to."""
    user = make_user(db_session, "ana@example.com")
    with engine.connect() as conn:
        stamp = conn.execute(User.__table__.select()).one().created_at
    assert stamp.tzinfo is None and stamp == user.created_at.replace(tzinfo=None)
