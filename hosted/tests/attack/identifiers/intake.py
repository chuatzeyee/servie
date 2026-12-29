from app.models import IntakeRequest


def rows(db, admin, mark):
    request = IntakeRequest(requester_name=f"Ana {mark}", requester_email="ana@example.com", summary=f"Mouse {mark}")
    db.add(request)
    db.flush()
    return {"request_id": request.id}


BODIES = {"POST /api/intake": lambda ids: {"requester_name": "Ana", "requester_email": "ana@example.com", "summary": "Mouse"}}
