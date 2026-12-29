from app.models import Network, Site, TaskCategory


def rows(db, admin, mark):
    key = mark.lower()  # the same in all three lists: the path's part has one name
    db.add_all([Network(key=key, name=f"Network {mark}", colour="red"), Site(key=key, name=f"Site {mark}"), TaskCategory(key=key, name=f"Category {mark}")])
    db.flush()
    return {"key": key}


BODIES = {
    "POST /api/reference/networks": lambda ids: {"name": "New", "colour": "red"},
    "PATCH /api/reference/networks/{key}": lambda ids: {"name": "Renamed"},
    "POST /api/reference/sites": lambda ids: {"name": "New"},
    "PATCH /api/reference/sites/{key}": lambda ids: {"name": "Renamed"},
    "POST /api/reference/categories": lambda ids: {"name": "New"},
    "PATCH /api/reference/categories/{key}": lambda ids: {"name": "Renamed"},
}
