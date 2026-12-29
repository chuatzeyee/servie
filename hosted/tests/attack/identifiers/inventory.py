from app.models import Asset, AssetTemplate, StorageLoan, Warehouse


def rows(db, admin, mark):
    empty, room = Warehouse(name=f"Empty {mark}", building="Main office"), Warehouse(name=f"Room {mark}", building="Main office")
    template = AssetTemplate(name=f"Template {mark}", network="corporate", asset_type="laptop")
    db.add_all([empty, room, template])
    db.flush()
    code = f"B{mark[::-1]}"  # without the mark: an answer repeats the code that was sent
    asset, lent = (Asset(inventory_number=f"{mark}-{n}", network="corporate", warehouse_id=room.id, barcode=barcode, is_storage_device=True)
                   for n, barcode in ((1001, code), (1002, "")))
    db.add_all([asset, lent])
    db.flush()
    loan = StorageLoan(asset_id=lent.id, borrower=mark, issued_by_id=admin.id)
    db.add(loan)
    db.flush()
    return {"warehouse_id": empty.id, "template_id": template.id, "asset_id": asset.id, "loan_id": loan.id, "code": code}


TEMPLATE = {"name": "New", "network": "corporate", "asset_type": "laptop"}
BODIES = {
    "POST /api/inventory/warehouses": lambda ids: {"name": "New", "building": "Main office"},
    "PATCH /api/inventory/warehouses/{warehouse_id}": lambda ids: {"note": "x"},
    "POST /api/inventory/templates": lambda ids: TEMPLATE,
    "PUT /api/inventory/templates/{template_id}": lambda ids: TEMPLATE,
    "POST /api/inventory/assets": lambda ids: {"inventory_number": "NEW-1", "network": "corporate", "warehouse_id": ids["warehouse_id"], "template_id": ids["template_id"]},
    "POST /api/inventory/assets/from-template/{template_id}": lambda ids: {"warehouse_id": ids["warehouse_id"], "inventory_numbers": ["NEW-2"]},
    "PATCH /api/inventory/assets/{asset_id}": lambda ids: {"warehouse_id": ids["warehouse_id"]},
    "POST /api/inventory/assets/{asset_id}/stage": lambda ids: {"stage": "imaging", "override": True},
    "POST /api/inventory/loans": lambda ids: {"asset_id": ids["asset_id"], "borrower": "x"},
}
QUERY = {"GET /api/inventory/assets": lambda ids: {"warehouse_id": ids["warehouse_id"]}}
ANSWERED = {"GET /api/inventory/assets": "a filter: there is nothing in a room of that number"}
