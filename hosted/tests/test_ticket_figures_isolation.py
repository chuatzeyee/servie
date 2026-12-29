"""One organisation's figures against another's tickets: each of the five endpoints, with the other's topics
and teams as filters, and before and after the other has figures of its own that are kept."""

from __future__ import annotations

import json
from datetime import date, datetime, timezone

import pytest
from sqlalchemy.orm import sessionmaker

from app.db import make_engine
from app.models import Role, SurveyResult, TicketBatch, TicketExclusion, TicketGapAck, TicketRow
from harness.client import CONTRACT
from harness.stack import FUNCTION, Organisation, api_address, owner, token_of
from tests.conftest import make_user
from ticket_data import fill

ENDPOINTS = [key for key, entry in CONTRACT.items() if entry["module"] in ("ticket_insight", "ticket_reports")]
TABLES = ("ticket_rows", "ticket_batches", "ticket_exclusions", "ticket_gap_acks", "survey_results", "ticket_versions", "ticket_answers")
MARK = "Zanzibar"
QUERIES = ("", "date_from=2026-09-01&date_to=2026-09-30", f"date_from=2026-09-01&date_to=2026-09-30&topic={MARK}&teams={MARK}")


@pytest.fixture()
def theirs(client):
    """Another organisation, whose every label and name has the same word in it."""
    organisation = Organisation()
    organisation.seed()
    database = make_engine(api_address(organisation.id), pool_size=1)
    with sessionmaker(bind=database, expire_on_commit=False)() as db:
        zoe = make_user(db, "zoe@example.com", role=Role.admin, name=MARK)
        fill(db, zoe, 7, date(2026, 9, 1), 30, 80)
        db.query(TicketRow).update({"topic": MARK, "team": MARK, "department": MARK, "application": MARK})
        db.add_all([SurveyResult(instance="A", question=MARK, value=3, taken_at=datetime(2026, 9, 2, tzinfo=timezone.utc)), TicketExclusion(topic="Printer Issue"),
                    TicketGapAck(dataset="incident", date_from=date(2026, 1, 1), date_to=date(2026, 12, 31), reason=MARK)])
        db.commit()
    database.dispose()
    return organisation


def held(organisation) -> dict:
    return {table: owner().execute(f"select to_jsonb(t)::text from servie.{table} t where org_id = %s order by 1", (organisation.id,)).fetchall()
            for table in TABLES}


def test_no_endpoint_is_forgotten():
    assert len(ENDPOINTS) == 5


def ask(client, email: str, organisation, endpoint: str, query: str):
    method, path = endpoint.split(" ")
    return client.request(method, f"{path}?{query}", headers={"Authorization": f"Bearer {token_of(email)}", "X-Servie-Org": organisation.address})


@pytest.mark.parametrize("own", [False, True])
@pytest.mark.parametrize("endpoint", ENDPOINTS)
def test_the_others_tickets_are_in_no_figure(client, db_session, organisation, theirs, endpoint, own):
    ann = make_user(db_session, "ann@example.com", role=Role.admin)
    if own:
        fill(db_session, ann, 1, date(2026, 9, 1), 30, 40)
    alone = [ask(client, ann.email, organisation, endpoint, query).json() for query in QUERIES]
    for query in QUERIES:  # now they have figures that are kept, under the same keys
        assert MARK in ask(client, "zoe@example.com", theirs, endpoint, query).text
    db_session.add(TicketBatch(filename="x", uploaded_by_id=ann.id))  # and mine are computed again
    db_session.commit()
    before = held(theirs)
    for query, first in zip(QUERIES, alone):
        for answer in (ask(client, ann.email, organisation, endpoint, query), ask(client, ann.email, organisation, endpoint, query)):
            told, was = answer.json(), json.loads(json.dumps(first))
            for either in (told, was):
                if endpoint == "POST /api/tickets/analyse" and either.get("data"):
                    either["data"].pop("generated_at")
            assert told == was
            assert MARK not in answer.text
    assert held(theirs) == before


@pytest.mark.parametrize("endpoint", ENDPOINTS)
def test_who_is_in_another_organisation_only_gets_nothing(client, theirs, endpoint):
    method, path = endpoint.split(" ")
    answer = client.request(method, FUNCTION + path, headers={"Authorization": f"Bearer {token_of('zoe@example.com')}"})
    assert answer.status_code in (401, 403) and MARK not in answer.text
