from app.models import AccessProfile

# `user_id` is given by users.py


def rows(db, admin, mark):
    profile = AccessProfile(name=f"Profile {mark}")
    db.add(profile)
    db.flush()
    return {"profile_id": profile.id}


BODIES = {
    "POST /api/access/profiles": lambda ids: {"name": "Copy", "copy_from": ids["profile_id"]},
    "PATCH /api/access/profiles/{profile_id}": lambda ids: {"name": "Renamed", "grants": {"tasks": {"level": "view"}}},
    "PUT /api/access/users/{user_id}/profile": lambda ids: {"profile_id": ids["profile_id"]},
    "PUT /api/access/users/{user_id}/overrides": lambda ids: {"overrides": {"tasks": {"level": "hidden"}}},
    "POST /api/access/view-as/end": lambda ids: {"target_id": ids["user_id"]},
}
QUERY = {"GET /api/access/history": lambda ids: {"user_id": ids["user_id"], "before_id": 2**31 - 1}}
ANSWERED = {"GET /api/access/history": "a filter: nobody of that number has done anything here"}
