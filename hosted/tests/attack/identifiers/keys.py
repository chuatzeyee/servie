from app.models import KeyIssue, WarehouseKey


def rows(db, admin, mark):
    key, out = WarehouseKey(label=f"Key {mark}", copies=5), WarehouseKey(label=f"Out {mark}")
    db.add_all([key, out])
    db.flush()
    issue = KeyIssue(key_id=out.id, holder=mark, issued_by_id=admin.id)
    db.add(issue)
    db.flush()
    return {"key_id": key.id, "issue_id": issue.id}


BODIES = {
    "POST /api/keys": lambda ids: {"label": "New", "warehouse_id": ids["warehouse_id"]},
    "PUT /api/keys/{key_id}": lambda ids: {"label": "Renamed", "warehouse_id": ids["warehouse_id"]},
    "POST /api/keys/{key_id}/issue": lambda ids: {"holder": "x"},
}
QUERY = {"GET /api/keys": lambda ids: {"warehouse_id": ids["warehouse_id"]}}
ANSWERED = {"GET /api/keys": "a filter: there is nothing in a room of that number"}
