"""The analysis of a period by the AI service: it writes from the digest, and the built-in summary takes
over when it is off or does not answer."""

from __future__ import annotations

from datetime import date

import pytest

from ai_help import NOTICE, Groq, said, service
from ticket_data import fill
from app.models import Role
from harness.stack import token_of
from tests.conftest import make_user

ANALYSE = "/api/tickets/analyse?date_from=2026-09-01&date_to=2026-09-30&scope=incident"


@pytest.fixture()
def groq(organisation):
    with service():
        yield Groq(organisation)


def test_it_writes_from_the_digest_and_the_summary_takes_over(client, db_session, groq):
    ann = make_user(db_session, "ann@example.com", role=Role.admin)
    fill(db_session, ann, 1, date(2026, 8, 1), 61, 200)
    headers = groq.headers({"Authorization": f"Bearer {token_of(ann.email)}"})

    def analyse() -> tuple[str, str]:
        answer = client.post(ANALYSE, headers=headers)
        assert answer.status_code == 200, answer.text
        return answer.json()["data"]["provider"], answer.json()["data"]["analysis"]

    groq.replies()
    off, short = analyse()
    assert off == "local" and short.startswith("**Sep 2026**: ") and groq.calls == []
    assert client.put("/api/ai", json={"on": True, "notice": NOTICE}, headers=headers).status_code == 200
    groq.replies(said("## Findings"), {"status": 500, "text": "down"})
    assert analyse() == ("groq", "## Findings")
    assert "Source: Incidents" in groq.sent and "Comparison period 2026-08-01 to 2026-08-31" in groq.sent
    assert analyse() == ("local", short)
