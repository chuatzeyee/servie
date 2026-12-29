from app.models import AppSetting

DECLARED = {"in_singapore": True, "terms": "servie-1", "dpa": "servie-1", "officer": {"name": "A", "email": "a@example.com"}}


def rows(db, admin, mark):
    db.add(AppSetting(key="org_name", value=f'"{mark}"'))
    return {"org_name": mark}


BODIES = {
    "POST /api/organisations": lambda ids: {"name": "New", "address": "a-new-one", "declaration": DECLARED},
    "POST /api/organisations/people": lambda ids: {"people": [{"email": "new@example.com", "full_name": "New", "profile_id": ids["profile_id"]}]},
    "POST /api/organisations/delete": lambda ids: {"confirm_name": ids["org_name"]},
}
NOT_IDENTIFIERS = {
    "GET /api/organisations/addresses/{address}": {"address": "says of any address only whether it is free"},
    "GET /api/organisations/export/{table}": {"table": "the name of a table, which every organisation has"},
}
