"""The same files sent to the function and to the self-hosted server, each into an organisation of its own with
the same secret: what they answer and what they store is the same but for the numbers of rows."""

from __future__ import annotations

import json
from contextlib import contextmanager

from sqlalchemy.orm import sessionmaker

from app.config import get_settings
from app.db import make_engine
from app.models import ImportMapping, Role, SurveyResult, TicketBackfill, TicketBatch, TicketPerson, TicketRow, User
from app.security import create_access_token
from harness.plugin import self_hosted
from harness.stack import Organisation, api_address, owner, token_of
from tests.conftest import make_user

UPLOAD, INSPECT = "/api/tickets/upload", "/api/tickets/import/inspect"
NUMBERS = {"id", "batch_id", "org_id", "created_at", "updated_at", "done_at", "uploaded_by_id"}
KEPT = (TicketBatch, TicketRow, TicketPerson, SurveyResult, ImportMapping, TicketBackfill)


def stored(db) -> dict[str, list]:
    found = {}
    for model in KEPT:
        columns = [c.key for c in model.__table__.columns if c.key not in NUMBERS]
        order = [model.id] if hasattr(model, "id") else list(model.__table__.primary_key.columns)
        found[model.__tablename__] = [tuple(getattr(row, c) for c in columns) for row in db.query(model).order_by(*order)]
        db.expire_all()
    found["import_mappings"] = [(a, b, json.loads(c), *rest) for a, b, c, *rest in found["import_mappings"]]
    return found


def _without_numbers(answer: dict) -> dict:
    data = answer.get("data")
    return {**answer, "data": {k: v for k, v in data.items() if k not in NUMBERS}} if isinstance(data, dict) else answer


class Twins:
    def __init__(self, client, db, theirs, their_db, their_user: User) -> None:
        self.client, self.db, self.theirs, self.their_db = client, db, theirs, their_db
        self.headers = {"Authorization": f"Bearer {token_of('ann@example.com')}"}
        self.their_headers = {"Authorization": f"Bearer {create_access_token(their_user.id, 'admin')}"}

    def send(self, name: str, blob: bytes, path: str = UPLOAD, **data) -> dict:
        """The answer, once both have given it and hold the same."""
        ours = self.client.post(path, files={"file": (name, blob)}, data=data, headers=self.headers)
        theirs = self.theirs.post(path, files={"file": (name, blob)}, data=data, headers=self.their_headers)
        assert (ours.status_code, _without_numbers(ours.json())) == (theirs.status_code, _without_numbers(theirs.json())), theirs.text
        mine, other = stored(self.db), stored(self.their_db)
        for table in mine:
            assert mine[table] == other[table], table
        return ours.json()


@contextmanager
def twins(client, db_session):
    make_user(db_session, "ann@example.com", role=Role.admin, name="Ann")
    organisation = Organisation()
    owner().execute("insert into servie.ticket_secrets (org_id, secret) values (%s, %s)", (organisation.id, get_settings().secret_key.encode()))
    organisation.seed()
    engine = make_engine(api_address(organisation.id), pool_size=2)
    with self_hosted(engine) as theirs, sessionmaker(bind=engine, expire_on_commit=False)() as their_db:
        yield Twins(client, db_session, theirs, their_db, make_user(their_db, "ann@example.com", role=Role.admin, name="Ann"))
    engine.dispose()
