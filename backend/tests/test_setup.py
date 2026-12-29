"""The first start: a new installation's one-time code, its first administrator and its secret key."""
import logging
import re
import threading

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event, func, select
from sqlalchemy.orm import sessionmaker

import app.db as db_module
from app import config, first_start
from app.db import Base, get_db
from app.main import create_app
from app.models import AccessProfile, AppMeta, AuditLog, IntakeRequest, User, UserStatus
from tests.conftest import login, make_user

PASSWORD = "correct-horse-battery"
BODY = {
    "full_name": "Robin Example", "email": "Robin@Example.com", "password": PASSWORD,
    "org_name": "Northwind", "short_name": "Tech", "timezone": "Asia/Tokyo",
}


@pytest.fixture()
def new_client(client, monkeypatch):
    """The app on a database nobody has set up, with no wrong tries yet."""
    monkeypatch.setattr(first_start, "_wrong", [])
    return client


def set_up(client, **changes):
    return client.post("/api/setup", json={"code": first_start._code, **BODY, **changes})


# ---------- the code ----------


def printed(caplog) -> list[str]:
    return re.findall(r"\b[A-Z0-9]{12}\b", " ".join(r.getMessage() for r in caplog.records))


def test_a_new_installation_prints_a_new_code_at_each_start(new_client, caplog):
    first = first_start._code
    with caplog.at_level(logging.WARNING), TestClient(new_client.app):
        assert printed(caplog) == [first_start._code]
    assert first_start._code != first
    assert len(first) == 12 and not set(first) & set("01OILS5B8Z2")


def test_the_code_is_never_stored_or_returned(new_client, engine):
    code = first_start._code
    answers = [new_client.get("/api/setup"), new_client.get("/api/profile"), set_up(new_client, code="wrong"),
               set_up(new_client)]
    assert [r.status_code for r in answers] == [200, 200, 403, 201]
    assert not any(code in r.text for r in answers)
    with engine.connect() as conn:
        for table in Base.metadata.sorted_tables:
            assert code not in str(conn.execute(select(table)).all()), table.name


def test_a_database_with_a_user_prints_nothing_and_needs_nothing(new_client, db_session, caplog):
    make_user(db_session, "pending@example.com", status=UserStatus.pending)
    caplog.clear()
    with caplog.at_level(logging.INFO), TestClient(new_client.app) as again:
        assert printed(caplog) == [] and "set up" not in caplog.text.lower()
        assert again.get("/api/setup").json()["data"] == {"needed": False}
        assert first_start._code == ""
        assert again.post("/api/setup", json={"code": "", **BODY}).status_code == 409


def test_a_wrong_code_makes_no_administrator(new_client, db_session):
    for code in ("", "WRONGWRONGWR", "é" * 12, first_start._code[:-1]):
        assert set_up(new_client, code=code).status_code == 403
    assert db_session.scalar(select(func.count(User.id))) == 0
    assert new_client.get("/api/setup").json()["data"] == {"needed": True}


def test_the_code_may_be_typed_in_small_letters_and_groups(new_client):
    code = first_start._code.lower()
    assert set_up(new_client, code=f" {code[:4]} {code[4:8]}-{code[8:]} ").status_code == 201


def test_five_wrong_tries_a_minute_for_everyone_and_the_right_code_still_works(new_client, monkeypatch):
    now = [1000.0]
    monkeypatch.setattr(first_start.time, "monotonic", lambda: now[0])
    tries = [
        new_client.post("/api/setup", json={"code": "WRONGWRONGWR", **BODY}, headers={"X-Forwarded-For": f"10.0.0.{i}"})
        for i in range(7)
    ]
    assert [r.status_code for r in tries] == [403] * 5 + [429] * 2
    now[0] += 61
    assert set_up(new_client, code="WRONGWRONGWR").status_code == 403
    for _ in range(10):
        set_up(new_client, code="WRONGWRONGWR")
    assert set_up(new_client).status_code == 201  # a stranger's tries never keep the administrator out


# ---------- the first administrator ----------


def test_setup_makes_the_administrator_and_signs_them_in(new_client, db_session):
    data = set_up(new_client).json()["data"]
    me = new_client.get("/api/users/me", headers={"Authorization": f"Bearer {data['access_token']}"}).json()["data"]
    assert (me["email"], me["full_name"], me["status"]) == ("robin@example.com", "Robin Example", "active")
    assert me["access"] == data["user"]["access"]
    assert {grant["level"] for grant in me["access"].values()} == {"manage"}
    assert data["user"]["words"] and data["user"]["ticket_system"]
    assert db_session.get(AccessProfile, me["profile_id"]).name == "Head"

    profile = new_client.get("/api/profile").json()["data"]
    assert (profile["name"], profile["short_name"], profile["timezone"]) == ("Northwind", "Tech", "Asia/Tokyo")
    assert profile["setup_needed"] is False
    assert login(new_client, "robin@example.com")
    assert db_session.scalar(select(AuditLog.action)) == "setup"
    assert PASSWORD not in str(db_session.scalars(select(AuditLog.detail)).all())


def test_after_setup_every_call_is_refused(new_client):
    code = first_start._code
    assert set_up(new_client).status_code == 201
    for again in (code, "WRONGWRONGWR", ""):
        for _ in range(3):
            assert set_up(new_client, code=again, email="other@example.com").status_code == 409


@pytest.mark.parametrize("bad", [
    {"timezone": "Mars/Olympus"}, {"password": "short"}, {"password": "x" * 73}, {"password": "abcdefgh\0ijk"}, {"email": "nobody"},
    {"org_name": "  "}, {"short_name": ""}, {"full_name": "   "},
])
def test_what_is_typed_is_checked(new_client, db_session, bad):
    assert set_up(new_client, **bad).status_code == 422
    assert db_session.scalar(select(func.count(User.id))) == 0


def test_two_calls_at_the_same_moment_make_one_administrator(tmp_path, monkeypatch):
    """Both find no user and both hold the code; the row that only one can insert decides."""
    engine = create_engine(f"sqlite:///{tmp_path / 'race.db'}", connect_args={"timeout": 30})
    event.listen(engine, "connect", lambda conn, _: conn.execute("PRAGMA foreign_keys=ON"))
    Base.metadata.create_all(engine)
    sessions = sessionmaker(bind=engine, expire_on_commit=False)
    monkeypatch.setattr(db_module, "SessionLocal", sessions)
    monkeypatch.setattr(first_start, "_code", "ACDEFGHJKMNP")
    app = create_app()

    def own_session():
        with sessions() as session:
            yield session

    app.dependency_overrides[get_db] = own_session
    both_in = threading.Barrier(2, timeout=10)
    checked = first_start.needed

    def wait_for_the_other(db):
        found = checked(db)
        db.rollback()
        both_in.wait()
        return found

    monkeypatch.setattr("app.routes.setup.needed", wait_for_the_other)
    client, answers = TestClient(app), []

    def call(name):
        answers.append(client.post("/api/setup", json={"code": "ACDEFGHJKMNP", **BODY, "email": f"{name}@example.com"}))

    threads = [threading.Thread(target=call, args=(name,)) for name in ("one", "two")]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert sorted(r.status_code for r in answers) == [201, 409]
    with sessions() as db:
        assert db.scalar(select(func.count(User.id))) == 1
    engine.dispose()


# ---------- until then ----------


def test_nobody_gets_in_around_setup(new_client, db_session):
    registering = new_client.post("/api/auth/register", json={
        "email": "stranger@example.com", "password": PASSWORD, "full_name": "Stranger"})
    asking = new_client.post("/api/intake", json={
        "requester_name": "Stranger", "requester_email": "stranger@example.com", "summary": "Hello"})
    signing_in = new_client.post("/api/auth/login", json={"email": "stranger@example.com", "password": PASSWORD})
    for resp in (registering, asking, signing_in):
        assert (resp.status_code, resp.json()["detail"]) == (409, first_start.NOT_YET)
    assert db_session.scalar(select(func.count(User.id))) == 0
    assert db_session.scalar(select(func.count(IntakeRequest.id))) == 0

    set_up(new_client)
    resp = new_client.post("/api/auth/register", json={
        "email": "stranger@example.com", "password": PASSWORD, "full_name": "Stranger"})
    assert resp.json()["data"]["status"] == "pending"


def test_a_database_from_before_setup_existed_is_set_up(client, db_session):
    make_user(db_session, "old@example.com")
    assert db_session.get(AppMeta, first_start.SET_UP) is None
    assert client.get("/api/profile").json()["data"]["setup_needed"] is False


# ---------- the secret key ----------


@pytest.fixture()
def settings_from(monkeypatch):
    """The settings read from these variables alone; what the other tests use comes back after."""
    held = config.get_settings()
    monkeypatch.setitem(config.Settings.model_config, "env_file", None)

    def read(**env):
        for name in ("SECRET_KEY", "ENVIRONMENT", "EXPOSE_DOCS"):
            monkeypatch.delenv(name, raising=False)
        for name, value in env.items():
            monkeypatch.setenv(name, value)
        return config.get_settings.__wrapped__()

    yield read
    assert config.get_settings() is held


@pytest.mark.parametrize("secret", [
    None, "", "short", "x" * 31, *config.WELL_KNOWN_SECRETS,
])
def test_production_refuses_a_weak_secret(settings_from, secret):
    env = {} if secret is None else {"SECRET_KEY": secret}
    with pytest.raises(RuntimeError, match="SECRET_KEY"):
        settings_from(ENVIRONMENT="prod", EXPOSE_DOCS="false", **env)


@pytest.mark.parametrize("secret", ["a1b2c3d4e5f6a7b8" * 2, "abcdef1" * 5])
def test_production_takes_any_other_secret(settings_from, secret):
    assert settings_from(ENVIRONMENT="prod", EXPOSE_DOCS="false", SECRET_KEY=secret).secret_key == secret


def test_elsewhere_a_missing_secret_is_random_at_each_start(settings_from, caplog):
    with caplog.at_level(logging.WARNING):
        one, two = settings_from().secret_key, settings_from().secret_key
    assert one != two and min(len(one), len(two)) >= 32
    assert "SECRET_KEY" in caplog.text and one not in caplog.text
    assert settings_from(SECRET_KEY="mine").secret_key == "mine"
