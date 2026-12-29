from app.models import User, UserStatus


def rows(db, admin, mark):
    person = User(email=f"person-{mark.lower()}@example.com", full_name=f"Person {mark}", status=UserStatus.active, password_hash="")
    db.add(person)
    db.flush()
    return {"user_id": person.id}


BODIES = {
    "POST /api/users/{user_id}/approve": lambda ids: {"profile_id": ids["profile_id"]},
    "PATCH /api/users/{user_id}": lambda ids: {"job_title_id": ids["title_id"]},
}
