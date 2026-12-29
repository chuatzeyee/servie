"""The public Python tests against the function: a pytest plugin.

The tests stay as they are. Their conftest is imported first and its `engine`, `db_session`, `client`,
`login` and `set_profile` are replaced here: the rows a test writes go to the stack's Postgres as
servie_api in an organisation of the test's own, and its requests go to the edge runtime.
Run it through hosted/prove.py.
"""

from __future__ import annotations

import sys
from contextlib import contextmanager

import pytest

from harness.stack import HOSTED, Organisation, api_address, owner, remove_organisations, token_of

sys.path.insert(0, str(HOSTED / "tools"))
import public_app  # noqa: E402, F401 (before anything of app)

import fastapi.testclient  # noqa: E402

from harness.client import FunctionClient, TheirClient, test_client  # noqa: E402

fastapi.testclient.TestClient = test_client  # before a test file takes it by name

import app.db as db_module  # noqa: E402
import tests.conftest as theirs  # noqa: E402
from app.db import get_db, make_engine  # noqa: E402
from app.main import create_app  # noqa: E402
from app.models import AccessProfile, AppSetting, JobTitle, Task, Team, User, Warehouse, WarehouseKey  # noqa: E402
from app.security import create_access_token  # noqa: E402
from sqlalchemy import select, union_all  # noqa: E402
from sqlalchemy.orm import sessionmaker  # noqa: E402

from harness import outcome, skipped  # noqa: E402

# what the self-hosted server's first start looks at before it adds its own rows
LOOKED_AT = (Warehouse, WarehouseKey, Task, JobTitle, Team, AccessProfile, User)


@pytest.fixture()
def organisation():
    from app.config import get_settings

    made = Organisation()
    # the self-hosted server's own secret, so that both give a person the same number
    owner().execute("insert into servie.ticket_secrets (org_id, secret) values (%s, %s)", (made.id, get_settings().secret_key.encode()))
    return made


@pytest.fixture()
def function_database(organisation):
    """The rows of the test's organisation, as the function sees them. Not `engine`: a test file may
    have one of its own, which the function would know nothing of."""
    made = make_engine(api_address(organisation.id), pool_size=2)
    yield made
    made.dispose()


@pytest.fixture()
def engine(function_database):
    return function_database


@pytest.fixture()
def db_session(function_database):
    session = sessionmaker(bind=function_database, expire_on_commit=False)()
    yield session
    session.close()


def _start(organisation: Organisation, session) -> None:
    """The rows that the app starts with. Where a test has put some of its own there first, the
    self-hosted server's own start decides what they mean."""
    if session.execute(union_all(*(select(m.id).limit(1).subquery().select() for m in LOOKED_AT))).first() is None:
        organisation.seed()
    else:
        from app.main import _seed

        _seed()
    session.commit()


@pytest.fixture()
def client(request, organisation, function_database, db_session, monkeypatch):
    monkeypatch.setattr(db_module, "engine", function_database)
    monkeypatch.setattr(db_module, "SessionLocal", sessionmaker(bind=function_database, expire_on_commit=False))
    _start(organisation, db_session)
    with FunctionClient(organisation) as made:
        request.node.stash[outcome.CLIENT] = made
        yield made


def login(client: FunctionClient, email: str, password: str = "") -> str:
    """In place of the password: the person signs in with the Google account of that address."""
    row = owner().execute("select status from servie.users where org_id = %s and email = %s",
                          (client.organisation.id, email.lower())).fetchone()
    assert row == ("active",), f"{email} cannot sign in: {row}"
    return token_of(email.lower())


@pytest.fixture()
def set_profile(function_database, monkeypatch):
    """As in the tests' conftest, and stored as settings, where the function reads them."""
    import json

    from app import org_profile, starter
    from app.app_settings import SETTINGS_KEYS

    def change(**values):
        with sessionmaker(bind=function_database)() as session:
            for key, value in values.items():
                monkeypatch.setitem(starter.ORG_DEFAULTS, key, value)
                if key in SETTINGS_KEYS:
                    session.merge(AppSetting(key=key, value=json.dumps(value)))
            session.commit()
        monkeypatch.setattr(org_profile, "_profile", None)

    return change


@pytest.fixture()
def same_answer(client, function_database):
    """`same_answer(user, "/api/keys")`: asks the function and the self-hosted server, which runs here in
    the process on the same rows, and returns the answer once both have given the same.

    For what the public tests check inside the Python code only (they count as "in process")."""
    with self_hosted(function_database) as theirs_client:
        def ask(user, path: str, method: str = "GET", **sent):
            mine = client.request(method, path, headers={"Authorization": f"Bearer {token_of(user.email)}"}, **sent)
            token = create_access_token(user.id, user.role.value, version=user.token_version)
            other = theirs_client.request(method, path, headers={"Authorization": f"Bearer {token}"}, **sent)
            assert mine.status_code == other.status_code, (mine.text, other.text)
            if "json" in other.headers["content-type"]:
                assert mine.json() == other.json()
            else:
                assert mine.content == other.content
            return mine

        yield ask


@contextmanager
def self_hosted(database):
    """The Python application on `database`, without its start: no migrations, no seeding, no jobs."""
    make_session = sessionmaker(bind=database, expire_on_commit=False)
    app = create_app()
    app.router.on_startup.clear()

    def session():
        with make_session() as db:
            yield db

    app.dependency_overrides[get_db] = session
    with TheirClient(app, raise_server_exceptions=False) as made:
        yield made


for replaced in (engine, db_session, client, set_profile, login):
    name = getattr(replaced, "__name__", None) or replaced._fixture_function.__name__
    setattr(theirs, name, replaced)


def pytest_make_parametrize_id(val, argname):
    """A file made while the tests are collected holds the time: several processes would each have a
    name of their own for the test."""
    return f"{argname}-file" if isinstance(val, bytes) and len(val) > 100 else None


def pytest_collection_modifyitems(items):
    for item in items:
        reasons = skipped.reasons(item.path.name)
        reason = reasons.get(getattr(item, "originalname", item.name)) or reasons.get("*")
        if reason and outcome.OWN_TESTS not in str(item.path):
            item.add_marker(pytest.mark.skip(reason=reason))


@pytest.hookimpl(wrapper=True)
def pytest_runtest_makereport(item, call):
    report = yield
    outcome.pytest_runtest_makereport_done(item, report)
    return report


def pytest_sessionfinish(session):
    remove_organisations()


def pytest_terminal_summary(terminalreporter):
    reports = [r for kind in ("passed", "failed", "skipped", "error") for r in terminalreporter.stats.get(kind, [])
               if hasattr(r, "user_properties")]
    found = outcome.tally([r for r in reports if "hosted/tests" not in r.nodeid])
    if not found:
        return
    outcome.save(found)
    line = terminalreporter.write_line
    line("")
    line(f"{'':38}" + "".join(f"{kind:>11}" for kind in outcome.KINDS))
    for name, counts in sorted(found.items()):
        line(f"{name:38}" + "".join(f"{counts[kind] or '':>11}" for kind in outcome.KINDS))
