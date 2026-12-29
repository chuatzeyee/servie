from datetime import datetime

from app.models import TicketBatch, TicketRow

# The figures take no identifier of a row. What can name another organisation's tickets is a label.


def rows(db, admin, mark):
    batch = TicketBatch(filename=f"{mark}.xlsx", dataset="incident", row_count=3, uploaded_by_id=admin.id)
    db.add(batch)
    db.flush()
    db.add_all(TicketRow(batch_id=batch.id, number=f"{mark}-{n}", opened=datetime(2026, 9, 1 + n, 9), topic=f"Topic {mark}", team=f"Team {mark}",
                         kind="Issue", state="Closed") for n in range(3))
    return {"ticket_topic": f"Topic {mark}", "ticket_team": f"Team {mark}"}


QUERY = {
    "GET /api/tickets/insight": lambda ids: {"topic": ids["ticket_topic"], "team": ids["ticket_team"]},
    "POST /api/tickets/analyse": lambda ids: {"topic": ids["ticket_topic"], "team": ids["ticket_team"]},
    "GET /api/tickets/report": lambda ids: {"teams": ids["ticket_team"]},
    "GET /api/tickets/mobile-summary": lambda ids: {"teams": ids["ticket_team"]},
    "GET /api/tickets/weekly-email": lambda ids: {"teams": ids["ticket_team"]},
}
ANSWERED = {
    "GET /api/tickets/insight": "a filter: no ticket here has that topic",
    "GET /api/tickets/report": "a filter: no ticket here has that team",
}
