from app.models import ActionItem, Huddle, HuddleItem, HuddleMinutes

# far above what the tables count by themselves
FIRST = 1_000_000_000


def rows(db, admin, mark):
    huddle = Huddle(title=f"Huddle {mark}", created_by_id=admin.id)
    db.add(huddle)
    db.flush()
    # the paths call both an agenda's item and an action item item_id: here the two have one number
    number = FIRST + huddle.id
    db.add_all([HuddleItem(id=number, huddle_id=huddle.id, title=mark, notes=mark), ActionItem(id=number, huddle_id=huddle.id, text=mark),
                HuddleMinutes(huddle_id=huddle.id, raw_transcript=mark, cleaned_minutes=mark)])
    db.flush()
    return {"huddle_id": huddle.id, "item_id": number}


BODIES = {
    "POST /api/huddles": lambda ids: {"title": "New"},
    "POST /api/huddles/{huddle_id}/items": lambda ids: {"task_id": ids["task_id"]},
    "POST /api/huddles/{huddle_id}/items/reorder": lambda ids: {"item_ids": [ids["item_id"]]},
    "POST /api/huddles/{huddle_id}/minutes": lambda ids: {"raw_transcript": "Ana: I will call"},
    "POST /api/huddles/{huddle_id}/action-items": lambda ids: {"text": "x", "assignee_id": ids["user_id"]},
}
QUERY = {"POST /api/huddles/{huddle_id}/status": lambda ids: {"new_status": "live"}}
