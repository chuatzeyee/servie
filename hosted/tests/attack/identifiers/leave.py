from app import clock
from app.models import LeaveEntry, LeaveType


def rows(db, admin, mark):
    entry = LeaveEntry(user_id=admin.id, leave_type=LeaveType.annual, start_date=clock.today(), end_date=clock.today(), note=mark)
    db.add(entry)
    db.flush()
    return {"entry_id": entry.id}


DAY = {"leave_type": "medical", "start_date": "2026-08-03", "end_date": "2026-08-04"}
BODIES = {"POST /api/leave": lambda ids: DAY, "PUT /api/leave/{entry_id}": lambda ids: DAY}
QUERY = {"GET /api/leave": lambda ids: {"user_id": ids["user_id"]}}
ANSWERED = {"GET /api/leave": "a filter: nobody of that number has reported leave"}
