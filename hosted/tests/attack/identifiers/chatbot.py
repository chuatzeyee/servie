from datetime import datetime

from app.models import ChatQuestion, KbArticle, TicketBatch, TicketRow


def rows(db, admin, mark):
    """An article and a resolved ticket that match the question asked below, and a question."""
    db.add(KbArticle(number="KB0000001", title=f"Unlock the label printer {mark}", body=f"Bring the locked printer to {mark}."))
    batch = TicketBatch(filename=f"{mark}.xlsx", dataset="incident", row_count=1, uploaded_by_id=admin.id)
    question = ChatQuestion(user_id=admin.id, question=f"Where is {mark}?", matched=False)
    db.add_all([batch, question])
    db.flush()
    db.add(TicketRow(batch_id=batch.id, number="INC0000001", opened=datetime(2026, 6, 1, 9), description=f"Label printer locked {mark}",
                     resolution_notes=f"Unlocked the label printer of {mark}"))
    return {"question_id": question.id}


ASKED = {"question": "My label printer is locked", "history": []}
BODIES = {
    "POST /api/chatbot/ask": lambda ids: ASKED,
    "POST /api/chatbot/ask/stream": lambda ids: ASKED,
    "POST /api/chatbot/feedback": lambda ids: {"id": ids["question_id"], "rating": 1},
    # a form with a file: tests/test_chatbot.py sends real parts, also with another organisation's import
    "POST /api/chatbot/kb": lambda ids: {},
}
