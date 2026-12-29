from app.models import Asset, StocktakeSession, Warehouse


def rows(db, admin, mark):
    room = Warehouse(name=f"Counted {mark}", building="Main office")
    db.add(room)
    db.flush()
    session = StocktakeSession(warehouse_id=room.id, quarter="2026-Q4", started_by_id=admin.id)
    db.add_all([session, Asset(inventory_number=f"{mark}-7001", network="corporate", warehouse_id=room.id)])
    db.flush()
    return {"session_id": session.id}


BODIES = {
    "POST /api/stocktake/sessions": lambda ids: {"warehouse_id": ids["warehouse_id"], "quarter": "2026-Q4"},
    "POST /api/stocktake/sessions/{session_id}/sight": lambda ids: {"heard": "7001"},
}
