from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from app import pack
from app.access import Level, has, require_access
from app.audit import log_action
from app.db import get_db
from app.envelope import ok
from app.models import (
    Asset,
    AssetMovement,
    AssetTemplate,
    MovementKind,
    Network,
    Site,
    Stage,
    StocktakeSession,
    StorageLoan,
    User,
    Warehouse,
    WarehouseKey,
)
from app.org_profile import get_profile, mid_sentence
from app.movements import record_movement
from app.routes.reference import _check_listed, _get_locked, _refuse_if_used
from app.webhook import post_event
from app.schemas import (
    AssetIn,
    AssetOut,
    AssetPatch,
    BatchFromTemplateIn,
    LoanIn,
    LoanOut,
    MovementOut,
    StageIn,
    TemplateIn,
    TemplateOut,
    WarehouseIn,
    WarehouseOut,
    WarehousePatch,
)

router = APIRouter(prefix="/api/inventory", tags=["inventory"])

inventory_view = require_access("inventory", Level.view)
inventory_manage = require_access("inventory", Level.manage)
# whoever takes stock, or manages Inventory: also while Stocktake is switched off
stage_edit = require_access("stocktake", Level.edit, ("inventory", Level.manage))

# Sequential lifecycle; repair loop and return path included.
ALLOWED_TRANSITIONS: dict[Stage, set[Stage]] = {
    Stage.new: {Stage.imaging},
    Stage.imaging: {Stage.ready},
    Stage.ready: {Stage.deployed},
    Stage.deployed: {Stage.repair, Stage.returned},
    Stage.repair: {Stage.ready, Stage.written_off},
    Stage.returned: {Stage.imaging, Stage.written_off},
    Stage.written_off: set(),
}


def _asset_out(asset: Asset) -> dict:
    return AssetOut.model_validate(asset).model_dump()


def _get_asset(db: Session, asset_id: int) -> Asset:
    asset = db.scalar(
        select(Asset).where(Asset.id == asset_id).options(selectinload(Asset.warehouse))
    )
    if asset is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Asset not found")
    return asset


# ---------- warehouses ----------


def _check_room_name(db: Session, name: str) -> None:
    if db.scalar(select(Warehouse).where(Warehouse.name == name)):
        raise HTTPException(status.HTTP_409_CONFLICT, "Another warehouse has this name. Choose another name")


@router.get("/warehouses")
def list_warehouses(user: User = Depends(inventory_view), db: Session = Depends(get_db)):
    rows = db.scalars(select(Warehouse).order_by(Warehouse.building, Warehouse.name)).all()
    return ok([WarehouseOut.model_validate(w).model_dump() for w in rows])


@router.post("/warehouses", status_code=status.HTTP_201_CREATED)
def create_warehouse(
    body: WarehouseIn, user: User = Depends(inventory_manage), db: Session = Depends(get_db)
):
    _check_room_name(db, body.name)
    wh = Warehouse(**body.model_dump())
    db.add(wh)
    db.flush()
    _check_listed(db, Site.name, wh.building, "site")
    log_action(db, user.id, "create_warehouse", "warehouse", wh.id)
    db.commit()
    return ok(WarehouseOut.model_validate(wh).model_dump())


@router.patch("/warehouses/{warehouse_id}")
def update_warehouse(
    warehouse_id: int,
    body: WarehousePatch,
    user: User = Depends(inventory_manage),
    db: Session = Depends(get_db),
):
    wh = _get_locked(db, Warehouse, warehouse_id, "Warehouse")
    changes = body.model_dump(exclude_unset=True)
    for field, value in changes.items():
        if value is None:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"{field} cannot be null")
    if changes.get("name", wh.name) != wh.name:
        _check_room_name(db, changes["name"])
    site_changed = changes.get("building", wh.building) != wh.building
    for field, value in changes.items():
        setattr(wh, field, value)
    db.flush()
    if site_changed:
        _check_listed(db, Site.name, wh.building, "site")
    log_action(db, user.id, "update_warehouse", "warehouse", wh.id, {"fields": sorted(changes)})
    db.commit()
    return ok(WarehouseOut.model_validate(wh).model_dump())


@router.delete("/warehouses/{warehouse_id}")
def delete_warehouse(
    warehouse_id: int, user: User = Depends(inventory_manage), db: Session = Depends(get_db)
):
    """Only an unused room. Its uses are counted before the delete, which would take its keys and
    their issue history along; the lock keeps new ones out meanwhile."""
    wh = _get_locked(db, Warehouse, warehouse_id, "Warehouse")
    _refuse_if_used(db, {
        thing: db.scalar(select(func.count(model.id)).where(model.warehouse_id == wh.id))
        for thing, model in (
            ("asset", Asset), ("key", WarehouseKey), ("stocktake", StocktakeSession)
        )
    })
    log_action(db, user.id, "delete_warehouse", "warehouse", wh.id, {"name": wh.name})
    db.delete(wh)
    db.commit()
    return ok()


# ---------- templates ----------


@router.get("/templates")
def list_templates(user: User = Depends(inventory_view), db: Session = Depends(get_db)):
    rows = db.scalars(select(AssetTemplate).order_by(AssetTemplate.name)).all()
    return ok([TemplateOut.model_validate(t).model_dump() for t in rows])


@router.post("/templates", status_code=status.HTTP_201_CREATED)
def create_template(
    body: TemplateIn, user: User = Depends(inventory_manage), db: Session = Depends(get_db)
):
    if db.scalar(select(AssetTemplate).where(AssetTemplate.name == body.name)):
        raise HTTPException(status.HTTP_409_CONFLICT, "Another template has this name. Choose another name")
    tpl = AssetTemplate(**body.model_dump())
    db.add(tpl)
    db.flush()
    _check_listed(db, Network.key, body.network, "network")
    log_action(db, user.id, "create_template", "template", tpl.id)
    db.commit()
    return ok(TemplateOut.model_validate(tpl).model_dump())


@router.put("/templates/{template_id}")
def update_template(
    template_id: int,
    body: TemplateIn,
    user: User = Depends(inventory_manage),
    db: Session = Depends(get_db),
):
    tpl = db.get(AssetTemplate, template_id)
    if tpl is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Template not found")
    if body.name != tpl.name and db.scalar(
        select(AssetTemplate).where(AssetTemplate.name == body.name)
    ):
        raise HTTPException(status.HTTP_409_CONFLICT, "Another template has this name. Choose another name")
    network_changed = body.network != tpl.network
    for field, value in body.model_dump().items():
        setattr(tpl, field, value)
    db.flush()
    if network_changed:
        _check_listed(db, Network.key, body.network, "network")
    log_action(db, user.id, "update_template", "template", tpl.id)
    db.commit()
    return ok(TemplateOut.model_validate(tpl).model_dump())


@router.delete("/templates/{template_id}")
def delete_template(
    template_id: int, user: User = Depends(inventory_manage), db: Session = Depends(get_db)
):
    tpl = db.get(AssetTemplate, template_id)
    if tpl is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Template not found")
    in_use = db.scalar(select(Asset.id).where(Asset.template_id == template_id).limit(1))
    if in_use:
        raise HTTPException(status.HTTP_409_CONFLICT, "Some assets still use this template. Give them another one first")
    log_action(db, user.id, "delete_template", "template", tpl.id, {"name": tpl.name})
    db.delete(tpl)
    db.commit()
    return ok()


# ---------- assets ----------


@router.get("/assets")
def list_assets(
    warehouse_id: int | None = None,
    network: str | None = None,
    stage: Stage | None = None,
    is_storage_device: bool | None = None,
    q: str | None = None,
    user: User = Depends(inventory_view),
    db: Session = Depends(get_db),
):
    stmt = (
        select(Asset)
        .options(selectinload(Asset.warehouse))
        .order_by(Asset.inventory_number)
    )
    if warehouse_id is not None:
        stmt = stmt.where(Asset.warehouse_id == warehouse_id)
    if network is not None:
        stmt = stmt.where(Asset.network == network)
    if stage is not None:
        stmt = stmt.where(Asset.stage == stage)
    if is_storage_device is not None:
        stmt = stmt.where(Asset.is_storage_device.is_(is_storage_device))
    if q:
        like = f"%{q}%"
        stmt = stmt.where(
            Asset.inventory_number.ilike(like)
            | Asset.serial_number.ilike(like)
            | Asset.model.ilike(like)
            | Asset.assigned_to.ilike(like)
            | Asset.barcode.ilike(like)
            | Asset.rfid_tag.ilike(like)
        )
    assets = db.scalars(stmt).all()
    return ok([_asset_out(a) for a in assets])


@router.get("/scan/{code:path}")
def scan_lookup(code: str, user: User = Depends(inventory_view), db: Session = Depends(get_db)):
    """Resolve a scanned code to an asset. Precedence: barcode, RFID tag,
    inventory number — each checked separately so a collision across
    namespaces resolves deterministically."""
    code = code.strip()
    if not code:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Enter a code")
    for column in (Asset.barcode, Asset.rfid_tag, Asset.inventory_number):
        asset = db.scalar(
            select(Asset).where(column == code).options(selectinload(Asset.warehouse))
        )
        if asset:
            return ok(_asset_out(asset))
    raise HTTPException(status.HTTP_404_NOT_FOUND, f"No asset matches '{code}'")


def _check_tag_conflicts(
    db: Session, barcode: str | None, rfid_tag: str | None, exclude_id: int | None = None
) -> None:
    for field, value in (("barcode", barcode), ("rfid_tag", rfid_tag)):
        if not value:
            continue
        stmt = select(Asset).where(getattr(Asset, field) == value)
        if exclude_id is not None:
            stmt = stmt.where(Asset.id != exclude_id)
        other = db.scalar(stmt)
        if other:
            raise HTTPException(
                status.HTTP_409_CONFLICT,
                f"{field.replace('_', ' ')} '{value}' is already on {other.inventory_number}",
            )


@router.get("/assets/{asset_id}/movements")
def asset_movements(
    asset_id: int, user: User = Depends(inventory_view), db: Session = Depends(get_db)
):
    _get_asset(db, asset_id)
    moves = db.scalars(
        select(AssetMovement)
        .where(AssetMovement.asset_id == asset_id)
        .options(selectinload(AssetMovement.actor))
        .order_by(AssetMovement.at.desc(), AssetMovement.id.desc())
    ).all()
    return ok([MovementOut.model_validate(m).model_dump() for m in moves])


@router.post("/assets", status_code=status.HTTP_201_CREATED)
def create_asset(
    body: AssetIn, user: User = Depends(inventory_manage), db: Session = Depends(get_db)
):
    if db.scalar(select(Asset).where(Asset.inventory_number == body.inventory_number.strip())):
        raise HTTPException(status.HTTP_409_CONFLICT, "This inventory number is already used")
    if db.get(Warehouse, body.warehouse_id) is None:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Unknown warehouse")
    data = body.model_dump()
    data["inventory_number"] = data["inventory_number"].strip()
    data["barcode"] = (data.get("barcode") or "").strip()
    data["rfid_tag"] = (data.get("rfid_tag") or "").strip()
    _check_tag_conflicts(db, data["barcode"], data["rfid_tag"])
    asset = Asset(**data)
    db.add(asset)
    db.flush()
    _check_listed(db, Network.key, body.network, "network")
    record_movement(db, asset.id, MovementKind.created, user.id, to_value=asset.stage.value)
    log_action(db, user.id, "create_asset", "asset", asset.id)
    db.commit()
    return ok(_asset_out(_get_asset(db, asset.id)))


@router.post("/assets/from-template/{template_id}", status_code=status.HTTP_201_CREATED)
def batch_from_template(
    template_id: int,
    body: BatchFromTemplateIn,
    user: User = Depends(inventory_manage),
    db: Session = Depends(get_db),
):
    tpl = db.get(AssetTemplate, template_id)
    if tpl is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Template not found")
    if db.get(Warehouse, body.warehouse_id) is None:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Unknown warehouse")
    numbers = [n.strip() for n in body.inventory_numbers if n.strip()]
    if not numbers:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Enter at least one inventory number")
    if len(set(numbers)) != len(numbers):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "An inventory number is in the list twice. Remove one and try again")
    existing = db.scalars(select(Asset.inventory_number).where(Asset.inventory_number.in_(numbers))).all()
    if existing:
        raise HTTPException(
            status.HTTP_409_CONFLICT, f"These inventory numbers are already used: {', '.join(existing)}"
        )
    created = []
    for num in numbers:
        asset = Asset(
            inventory_number=num,
            asset_type=tpl.asset_type,
            model=tpl.model,
            os=tpl.os,
            network=tpl.network,
            warehouse_id=body.warehouse_id,
            template_id=tpl.id,
        )
        db.add(asset)
        created.append(asset)
    db.flush()
    _check_listed(db, Network.key, tpl.network, "network")
    for a in created:
        record_movement(db, a.id, MovementKind.created, user.id, to_value=a.stage.value)
    log_action(
        db, user.id, "batch_create_assets", "template", tpl.id, {"count": len(created)}
    )
    db.commit()
    return ok([_asset_out(_get_asset(db, a.id)) for a in created])


@router.patch("/assets/{asset_id}")
def update_asset(
    asset_id: int,
    body: AssetPatch,
    user: User = Depends(inventory_manage),
    db: Session = Depends(get_db),
):
    asset = _get_asset(db, asset_id)
    changes = body.model_dump(exclude_unset=True)
    if "inventory_number" in changes and changes["inventory_number"]:
        changes["inventory_number"] = changes["inventory_number"].strip()
    for tag_field in ("barcode", "rfid_tag"):
        if tag_field in changes:
            changes[tag_field] = (changes[tag_field] or "").strip()
    _check_tag_conflicts(
        db, changes.get("barcode"), changes.get("rfid_tag"), exclude_id=asset.id
    )
    new_num = changes.get("inventory_number")
    if new_num and new_num != asset.inventory_number:
        if db.scalar(select(Asset).where(Asset.inventory_number == new_num)):
            raise HTTPException(status.HTTP_409_CONFLICT, "This inventory number is already used")
    if "warehouse_id" in changes and db.get(Warehouse, changes["warehouse_id"]) is None:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Unknown warehouse")
    network_changed = changes.get("network", asset.network) != asset.network
    # network/asset_type/warehouse_id/inventory_number map to NOT NULL columns.
    non_nullable = {"inventory_number", "network", "asset_type", "warehouse_id"}
    old_wh = asset.warehouse.name if asset.warehouse else ""
    old_assigned = asset.assigned_to
    old_barcode, old_rfid = asset.barcode, asset.rfid_tag
    for field, value in changes.items():
        if value is None and field in non_nullable:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"{field} cannot be null")
        setattr(asset, field, value)
    db.flush()
    if network_changed:
        _check_listed(db, Network.key, asset.network, "network")
    if "warehouse_id" in changes:
        new_wh = db.get(Warehouse, asset.warehouse_id)
        if new_wh and new_wh.name != old_wh:
            record_movement(
                db, asset.id, MovementKind.warehouse, user.id,
                from_value=old_wh, to_value=new_wh.name,
            )
    if "assigned_to" in changes and (changes["assigned_to"] or "") != old_assigned:
        record_movement(
            db, asset.id, MovementKind.assigned, user.id,
            from_value=old_assigned, to_value=changes["assigned_to"] or "",
        )
    tag_bits = []
    if "barcode" in changes and (changes["barcode"] or "") != old_barcode:
        tag_bits.append(f"barcode {changes['barcode'] or '(cleared)'}")
    if "rfid_tag" in changes and (changes["rfid_tag"] or "") != old_rfid:
        tag_bits.append(f"RFID {changes['rfid_tag'] or '(cleared)'}")
    if tag_bits:
        record_movement(
            db, asset.id, MovementKind.tagged, user.id, to_value=", ".join(tag_bits)
        )
    log_action(db, user.id, "update_asset", "asset", asset.id, {"fields": sorted(changes.keys())})
    db.commit()
    return ok(_asset_out(_get_asset(db, asset.id)))


@router.post("/assets/{asset_id}/stage")
def set_stage(
    asset_id: int,
    body: StageIn,
    user: User = Depends(stage_edit),
    db: Session = Depends(get_db),
):
    asset = _get_asset(db, asset_id)
    if body.override:
        if not has(db, user, "inventory", Level.manage):
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Only managers can override stages")
        log_action(
            db, user.id, "stage_override", "asset", asset.id,
            {"from": asset.stage.value, "to": body.stage.value},
        )
    else:
        if body.stage not in ALLOWED_TRANSITIONS[asset.stage]:
            raise HTTPException(
                status.HTTP_400_BAD_REQUEST,
                f"This asset can't go from {asset.stage.value} to {body.stage.value}",
            )
        log_action(
            db, user.id, "stage_change", "asset", asset.id,
            {"from": asset.stage.value, "to": body.stage.value},
        )
    record_movement(
        db, asset.id, MovementKind.stage, user.id,
        from_value=asset.stage.value, to_value=body.stage.value,
        note="manager override" if body.override else "",
    )
    asset.stage = body.stage
    db.commit()
    return ok(_asset_out(_get_asset(db, asset.id)))


@router.delete("/assets/{asset_id}")
def delete_asset(
    asset_id: int, user: User = Depends(inventory_manage), db: Session = Depends(get_db)
):
    asset = _get_asset(db, asset_id)
    loan = db.scalar(select(StorageLoan).where(StorageLoan.asset_id == asset_id))
    if loan:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            f"This asset has {mid_sentence(get_profile().storage_item)} loans in its history. Archive it instead",
        )
    log_action(
        db, user.id, "delete_asset", "asset", asset.id,
        {"inventory_number": asset.inventory_number},
    )
    db.delete(asset)
    db.commit()
    return ok()


# ---------- storage device loans ----------


def _storage_kind() -> str:
    return mid_sentence(pack.value("ORG_DEFAULTS")["storage_title"] or get_profile().storage_item)


@router.get("/loans")
def list_loans(
    open_only: bool = False,
    user: User = Depends(inventory_view),
    db: Session = Depends(get_db),
):
    stmt = (
        select(StorageLoan)
        .options(
            selectinload(StorageLoan.asset).selectinload(Asset.warehouse),
            selectinload(StorageLoan.issued_by),
        )
        .order_by(StorageLoan.issued_at.desc())
    )
    if open_only:
        stmt = stmt.where(StorageLoan.returned_at.is_(None))
    loans = db.scalars(stmt).all()
    return ok([LoanOut.model_validate(loan).model_dump() for loan in loans])


@router.post("/loans", status_code=status.HTTP_201_CREATED)
def issue_loan(
    body: LoanIn, user: User = Depends(inventory_manage), db: Session = Depends(get_db)
):
    asset = _get_asset(db, body.asset_id)
    if not asset.is_storage_device:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, f"Asset is not a {_storage_kind()}")
    open_loan = db.scalar(
        select(StorageLoan).where(StorageLoan.asset_id == asset.id, StorageLoan.returned_at.is_(None))
    )
    if open_loan:
        raise HTTPException(status.HTTP_409_CONFLICT, f"{get_profile().storage_item} already on loan{pack.value('ORG_DEFAULTS')['on_loan_note']}")
    loan = StorageLoan(
        asset_id=asset.id, borrower=body.borrower, issued_by_id=user.id, due_back=body.due_back
    )
    db.add(loan)
    db.flush()
    record_movement(db, asset.id, MovementKind.loan_out, user.id, to_value=body.borrower)
    log_action(db, user.id, "issue_storage_loan", "loan", loan.id, {"borrower": body.borrower})
    db.commit()
    db.refresh(loan)
    due = f", due back {body.due_back}" if body.due_back else ""
    post_event(
        "storage_loan_out",
        f"{get_profile().storage_item} {asset.inventory_number} loaned to {body.borrower} by {user.full_name}{due}",
        {"asset": asset.inventory_number, "borrower": body.borrower,
         "issued_by": user.full_name,
         "due_back": body.due_back.isoformat() if body.due_back else None},
    )
    return ok(LoanOut.model_validate(loan).model_dump())


@router.post("/loans/{loan_id}/return")
def return_loan(
    loan_id: int, user: User = Depends(inventory_manage), db: Session = Depends(get_db)
):
    loan = db.get(StorageLoan, loan_id)
    if loan is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Loan not found")
    if loan.returned_at is not None:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Loan already returned")
    loan.returned_at = datetime.now(timezone.utc)
    record_movement(db, loan.asset_id, MovementKind.loan_return, user.id, from_value=loan.borrower)
    log_action(db, user.id, "return_storage_loan", "loan", loan.id)
    db.commit()
    db.refresh(loan)
    asset = db.get(Asset, loan.asset_id)
    post_event(
        "storage_loan_return",
        f"{get_profile().storage_item} {asset.inventory_number if asset else loan.asset_id} returned by "
        f"{loan.borrower} (logged by {user.full_name})",
        {"asset": asset.inventory_number if asset else None, "borrower": loan.borrower,
         "logged_by": user.full_name},
    )
    return ok(LoanOut.model_validate(loan).model_dump())
