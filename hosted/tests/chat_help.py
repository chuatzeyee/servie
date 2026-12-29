"""Articles, tickets and people for the tests of IT help."""

from __future__ import annotations

import json
from datetime import datetime

from app.models import KbArticle, TicketBatch, TicketRow, User, UserOverride
from harness.stack import token_of
from sqlalchemy import select
from tests.conftest import make_user

PROBLEM = "keeps asking"
OUTLOOK = {"question": "Outlook asks for my password"}
PRINTER = {"question": "My label printer is locked"}


def signed_in(person) -> dict:
    return {"Authorization": f"Bearer {token_of(person.email)}"}


def without_tickets(db, email="staff@example.com", module="tickets"):
    person = make_user(db, email)
    db.add(UserOverride(user_id=person.id, module=module, level="hidden", scope=None))
    db.commit()
    return signed_in(person)


def add_ticket(db, number="INC900", notes="Cleared cached credentials in Credential Manager. Same fix as INC0099999.",
               description="Outlook keeps asking for password", system="servicenow", **more):
    who = db.scalar(select(User).where(User.email == "up@example.com")) or make_user(db, "up@example.com")
    batch = TicketBatch(filename="x.xlsx", dataset="incident", system=system, row_count=1, uploaded_by_id=who.id)
    db.add(batch)
    db.flush()
    row = TicketRow(batch_id=batch.id, number=number, description=description, resolution_notes=notes, opened=datetime(2026, 6, 1, 9),
                    **{"topic": "Email", "kind": "Issue", "state": "Closed", **more})
    db.add(row)
    db.commit()
    return row


def add_article(db, number="KB0000001", title="Unlock the Label printer", body="Bring the locked printer to the IT desk with its cable.", **more):
    db.add(KbArticle(number=number, title=title, body=body, knowledge_base="Knowledge base", **more))
    db.commit()


def events(response) -> list[tuple[str, dict]]:
    out, name = [], None
    for line in response.text.split("\n"):
        if line.startswith("event: "):
            name = line[7:]
        elif line.startswith("data: "):
            out.append((name, json.loads(line[6:])))
    return out


def text_of(found) -> str:
    return "".join(data["text"] for name, data in found if name == "delta")
