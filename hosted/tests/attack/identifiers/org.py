from app.models import JobTitle, OrgRole, Team


def rows(db, admin, mark):
    title, team, empty = JobTitle(name=f"Title {mark}", sort=9), Team(name=f"Team {mark}"), Team(name=f"Empty {mark}")
    db.add_all([title, team, empty])
    db.flush()
    role = OrgRole(team_id=team.id, name=f"Role {mark}")
    db.add(role)
    db.flush()
    titles = [t.id for t in db.query(JobTitle)]
    return {"title_id": title.id, "team_id": empty.id, "role_id": role.id, "title_ids": titles}


BODIES = {
    "POST /api/org/titles": lambda ids: {"name": "New"},
    "PATCH /api/org/titles/{title_id}": lambda ids: {"name": "Renamed"},
    "PUT /api/org/titles/order": lambda ids: {"ids": ids["title_ids"]},
    "POST /api/org/teams": lambda ids: {"name": "New"},
    "PATCH /api/org/teams/{team_id}": lambda ids: {"leader_id": ids["user_id"]},
    "POST /api/org/roles": lambda ids: {"team_id": ids["team_id"], "name": "New", "lead_id": ids["user_id"]},
    "PATCH /api/org/roles/{role_id}": lambda ids: {"team_id": ids["team_id"], "lead_id": ids["user_id"]},
    "PUT /api/org/roles/{role_id}/members": lambda ids: {"user_ids": [ids["user_id"]]},
}
