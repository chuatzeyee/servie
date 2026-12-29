import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.environ["DATABASE_URL"] = "sqlite://"  # in-memory
# TEST_DATABASE_URL=postgresql://... runs the tests on PostgreSQL instead, in a schema per process
POSTGRES = os.environ.get("TEST_DATABASE_URL", "")
# Shared tests run against the starter values, whatever values the installation has of its own.
os.environ["SVCLAND_PACK"] = "starter"

from contextlib import contextmanager
from importlib.util import find_spec

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import app.db as db_module
from app import migrations
from app.db import Base, get_db, make_engine
from app.limiter import limiter

limiter.enabled = False
from app.main import create_app
from app.models import Role, User, UserStatus
from app.security import hash_password, pwd_context

# tests only: the cheapest bcrypt, since every test makes and signs in throwaway users
pwd_context.update(bcrypt__rounds=4)

if find_spec("tests.optional_modules"):
    from tests.optional_modules import *  # noqa: F403 (its fixtures)


@pytest.fixture(scope="session")
def _postgres():
    """This process's schema on TEST_DATABASE_URL, created whole once."""
    if not POSTGRES:
        yield None
        return
    schema = f"test_{os.getpid()}"
    server = make_engine(POSTGRES)
    with server.begin() as conn:
        conn.exec_driver_sql(f"DROP SCHEMA IF EXISTS {schema} CASCADE")
        conn.exec_driver_sql(f"CREATE SCHEMA {schema}")
    eng = make_engine(server.url.update_query_dict({"options": f"-csearch_path={schema}"}).render_as_string(False))
    migrations.run(eng)
    yield eng
    eng.dispose()
    with server.begin() as conn:
        conn.exec_driver_sql(f"DROP SCHEMA {schema} CASCADE")
    server.dispose()


@contextmanager
def empty_database(postgres, sqlite_url="sqlite://", **options):
    """An up to date database with no rows: on PostgreSQL this process's schema, emptied, else a new
    SQLite one."""
    if postgres is None:
        eng = make_engine(sqlite_url, **options)
        migrations.run(eng)
    else:
        eng = postgres
        with eng.begin() as conn:
            used = " UNION ALL ".join(
                f"SELECT '{name}' WHERE EXISTS (SELECT 1 FROM \"{name}\")" for name in Base.metadata.tables)
            for table in conn.exec_driver_sql(used).scalars().all():  # a TRUNCATE of every table takes 0.3 s
                conn.exec_driver_sql(f'TRUNCATE "{table}" CASCADE')
            conn.exec_driver_sql(
                "SELECT setval(quote_ident(sequencename)::regclass, 1, false) FROM pg_sequences "
                "WHERE schemaname = current_schema() AND last_value IS NOT NULL")
            migrations._record(conn, migrations.MIGRATIONS[-1][0])
    yield eng
    eng.dispose()


@pytest.fixture()
def engine(_postgres):
    with empty_database(_postgres, poolclass=StaticPool) as eng:
        yield eng


@pytest.fixture()
def db_session(engine):
    TestSession = sessionmaker(bind=engine, expire_on_commit=False)
    session = TestSession()
    yield session
    session.close()


@pytest.fixture()
def client(engine, db_session, monkeypatch):
    TestSession = sessionmaker(bind=engine, expire_on_commit=False)
    monkeypatch.setattr(db_module, "engine", engine)
    monkeypatch.setattr(db_module, "SessionLocal", TestSession)
    monkeypatch.setattr("app.main._start_warm_ups", lambda: None)

    app = create_app()

    def override_get_db():
        session = TestSession()
        try:
            yield session
        finally:
            session.close()

    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as c:
        yield c


def make_user(db, email, role=Role.engineer, status=UserStatus.active, name=None):
    user = User(
        email=email,
        password_hash=hash_password("correct-horse-battery"),
        full_name=name or email.split("@")[0].title(),
        role=role,
        status=status,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


def login(client, email, password="correct-horse-battery"):
    resp = client.post("/api/auth/login", json={"email": email, "password": password})
    assert resp.status_code == 200, resp.text
    return resp.json()["data"]["access_token"]


def auth_headers(client, db, email, role=Role.engineer):
    make_user(db, email, role=role)
    token = login(client, email)
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture()
def admin_headers(client, db_session):
    return auth_headers(client, db_session, "head@example.com", role=Role.admin)


@pytest.fixture()
def manager_headers(client, db_session):
    return auth_headers(client, db_session, "manager@example.com", role=Role.manager)


@pytest.fixture()
def engineer_headers(client, db_session):
    return auth_headers(client, db_session, "eng@example.com", role=Role.engineer)


@pytest.fixture()
def assistant_headers(client, db_session):
    return auth_headers(client, db_session, "helper@example.com", role=Role.assistant)


@pytest.fixture(autouse=True)
def _fresh_org_profile(monkeypatch):
    """The organisation profile is process-wide: no test inherits another's."""
    from app import org_profile

    monkeypatch.setattr(org_profile, "_profile", None)
    monkeypatch.setattr(org_profile, "_stale", False, raising=False)
    monkeypatch.setattr(org_profile, "_retry_at", 0.0, raising=False)


@pytest.fixture()
def set_profile(monkeypatch):
    """Change what the profile holds until Admin edits it, e.g. set_profile(timezone="Asia/Tokyo").
    Set under the database, so it also holds for an app started later in the test."""
    from app import org_profile, starter

    def change(**values):
        for key, value in values.items():
            monkeypatch.setitem(starter.ORG_DEFAULTS, key, value)
        monkeypatch.setattr(org_profile, "_profile", None)

    return change


@pytest.fixture()
def _plus_eight_from_april(set_profile):
    """For tests whose dates assume this time zone and year (`pytestmark`, as `_warehouses`)."""
    set_profile(timezone="Asia/Manila", fy_start_month=4)


@pytest.fixture()
def freeze(monkeypatch):
    """Stop the organisation's clock (app.clock) at an aware instant."""
    from datetime import datetime

    from app import clock

    def at(instant):
        class Frozen(datetime):
            @classmethod
            def now(cls, tz=None):
                return instant.astimezone(tz)

        monkeypatch.setattr(clock, "datetime", Frozen)

    return at


@pytest.fixture(autouse=True)
def _fresh_ticket_cache():
    from app.ticket_cache import bump
    from app.ticket_taxonomy import EXCLUDED_TOPICS

    bump()
    EXCLUDED_TOPICS.clear()  # process-wide: no test inherits another's excluded topics
    yield
    EXCLUDED_TOPICS.clear()


@pytest.fixture()
def _warehouses(db_session):
    """Starter installs seed no warehouses. Opt-in (`pytestmark =
    pytest.mark.usefixtures("_warehouses")` per module) for tests that need
    one. Not autouse: a starter install genuinely starts with none, and some tests
    (see test_starter_install.py) need to see that."""
    from app.models import Warehouse

    db_session.add_all(
        [
            Warehouse(name="North Store", building="North", room="1-01", note=""),
            Warehouse(name="South Annex", building="South", room="2-02", note=""),
        ]
    )
    db_session.commit()
