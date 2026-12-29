from collections.abc import Generator
from urllib.parse import unquote

from sqlalchemy import Engine, String, create_engine, event
from sqlalchemy.engine import make_url
from sqlalchemy.exc import ArgumentError
from sqlalchemy.ext.compiler import compiles
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.config import get_settings

PAGE_CACHE_KIB = 64 * 1024  # per connection; SQLite takes a negative cache_size as KiB
# How long a write waits for running reads to finish before "database is locked". SQLite's default of
# 5 s is short for a long read on a slow disk. WAL would let them overlap but is unsafe on a network
# disk; use PostgreSQL when waiting is not enough.
BUSY_TIMEOUT_S = 60
MAX_DB_ID = 2**31 - 1  # PostgreSQL's largest INTEGER, which ids are: a bigger one must not reach a query

# PostgreSQL, for one server process on a small machine: requests run on 40 threads at most, and a
# server allows 100 connections by default
POSTGRES_POOL = {
    "pool_size": 10,
    "max_overflow": 10,
    "pool_timeout": 30,
    "pool_pre_ping": True,  # a connection from before the database restarted is replaced, not used
    "connect_args": {"connect_timeout": 5},
}


class Base(DeclarativeBase):
    pass


@compiles(String, "postgresql")
def _text(type_, compiler, **kw) -> str:
    """A String has no length limit on PostgreSQL, as on SQLite: the schemas limit what people send,
    and a text the app puts together (a notification, an imported ticket) must not fail on a column."""
    return "TEXT"


def _sqlite_connection(conn, _) -> None:
    cur = conn.cursor()
    cur.execute("PRAGMA foreign_keys=ON")  # SQLite ignores FK constraints unless enabled per-connection
    # A page cache big enough for the whole database: a connection reads the file once and keeps it until
    # the next write, where SQLite's 2 MB default reads it from the disk again for each query. It takes
    # up to 64 MB of memory per pooled connection; use PostgreSQL when the database outgrows that.
    cur.execute(f"PRAGMA cache_size=-{PAGE_CACHE_KIB}")
    cur.close()


def _postgres_connection(conn, _) -> None:
    """Times come back as SQLite gives them: naive, and in UTC as they were written. The ticket
    system's local times are stored naive, so any other zone would move them."""
    from psycopg.types.datetime import TimestamptzLoader

    class NaiveLoader(TimestamptzLoader):
        def load(self, data):
            return super().load(data).replace(tzinfo=None)

    conn.execute(f"SELECT set_config('timezone', 'UTC', false), set_config('lock_timeout', '{BUSY_TIMEOUT_S}s', false)")
    conn.commit()
    conn.adapters.register_loader("timestamptz", NaiveLoader)


def make_engine(address: str, **options) -> Engine:
    """An engine for DATABASE_URL: SQLite, or PostgreSQL as postgres:// or postgresql://."""
    try:
        url = make_url(address)
        sqlite = url.get_backend_name() == "sqlite"
        if not sqlite:
            hosts = f"{url.host or ''}{''.join(url.normalized_query.get('host', ()))}"
            # a second @, or an encoded one in a host, belongs to the password: part of it would be
            # taken for the host and shown
            if (url.get_backend_name() not in ("postgres", "postgresql") or not hosts
                    or address.count("@") > 1 or "@" in unquote(hosts)):
                raise ValueError
            url = url.set(drivername="postgresql+psycopg")
    except (ArgumentError, ValueError):
        # says nothing of what it holds: a wrongly written password can be in any part of it
        raise ValueError(
            "DATABASE_URL is not a database address such as postgresql://user:password@db.example.com:5432/svcland. "
            "Signs such as @ : / in the user name or password must be percent-encoded."
        ) from None
    if sqlite:
        connect_args = {"check_same_thread": False, "timeout": BUSY_TIMEOUT_S}
        engine = create_engine(url, connect_args=connect_args, **options)
        event.listen(engine, "connect", _sqlite_connection)
    else:
        engine = create_engine(url, **(POSTGRES_POOL | options))
        event.listen(engine, "connect", _postgres_connection)
    return engine


engine = make_engine(get_settings().database_url)
SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


def get_db() -> Generator[Session, None, None]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
