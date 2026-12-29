"""While tickets are imported other people can save: everything slow comes before the first write."""

import sqlite3

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import sessionmaker

import app.db as db_module
from app.db import make_engine
from app.main import create_app
from app.migrations import run
from app.routes import tickets
from tests.conftest import auth_headers
from tests.ticket_fixtures import _make_xlsx, upload


@pytest.fixture()
def on_disk(tmp_path, monkeypatch):
    path = tmp_path / "app.db"
    engine = make_engine(f"sqlite:///{path}")
    run(engine)
    monkeypatch.setattr(db_module, "engine", engine)
    monkeypatch.setattr(db_module, "SessionLocal", sessionmaker(bind=engine, expire_on_commit=False))
    monkeypatch.setattr("app.main._start_warm_ups", lambda: None)
    with TestClient(create_app()) as client, db_module.SessionLocal() as db:
        yield path, client, auth_headers(client, db, "a@example.com")
    engine.dispose()


def test_somebody_else_can_save_while_the_tickets_are_prepared(on_disk, monkeypatch):
    path, client, headers = on_disk
    row = ["INC1", "01/06/2026 09:00:00", "Ann Lee", "Finance", "", "", "", "VPN is down", "Open", "Desk", "Bo Tan"]
    assert upload(client, headers, content=_make_xlsx([row])).status_code == 201
    saved, monkey = [], tickets.classify

    def save_meanwhile(*args):
        other = sqlite3.connect(path, timeout=0)  # refused at once if the import holds the lock
        other.execute("INSERT INTO app_meta (key, value) VALUES (?, '')", (f"save {len(saved)}",))
        other.commit()
        other.close()
        saved.append(1)
        return monkey(*args)

    monkeypatch.setattr(tickets, "classify", save_meanwhile)
    monkeypatch.setattr(tickets, "CHUNK", 2)
    # without the caller: the earlier rows are read as well
    more = _make_xlsx([[f"INC{n}", "", "", "", "", "", "", "VPN is down", "Open", "Desk", ""] for n in range(1, 8)])
    assert upload(client, headers, content=more).json()["data"]["receipt"]["updated"] == 1
    assert len(saved) == 7
