from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.access import Level, require_access
from app.audit import log_action
from app.db import get_db
from app.envelope import ok
from app.models import KeyIssue, Site, User, Warehouse, WarehouseKey
from app.routes.reference import _check_listed
from app.schemas import KeyIn, KeyIssueIn, KeyIssueOut, KeyOut
from app.webhook import post_event


def _key_name(key: WarehouseKey) -> str:
    prefix = f"Key #{key.registry_no} " if key.registry_no else "Key "
    return f"{prefix}{key.label}"

router = APIRouter(prefix="/api/keys", tags=["keys"])

inventory_view = require_access("inventory", Level.view)
inventory_manage = require_access("inventory", Level.manage)


def _serialize(db: Session, key: WarehouseKey) -> dict:
    open_issues = db.scalars(
        select(KeyIssue)
        .where(KeyIssue.key_id == key.id, KeyIssue.returned_at.is_(None))
        .options(selectinload(KeyIssue.issued_by))
        .order_by(KeyIssue.issued_at)
    ).all()
    data = KeyOut.model_validate(key).model_dump()
    data["open_issues"] = [KeyIssueOut.model_validate(i).model_dump() for i in open_issues]
    return data


def _get_key(db: Session, key_id: int) -> WarehouseKey:
    key = db.scalar(
        select(WarehouseKey)
        .where(WarehouseKey.id == key_id)
        .options(selectinload(WarehouseKey.warehouse))
    )
    if key is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Key not found")
    return key


def _check_registry_no(db: Session, registry_no: int | None, exclude_id: int | None = None) -> None:
    if registry_no is None:
        return
    stmt = select(WarehouseKey).where(WarehouseKey.registry_no == registry_no)
    if exclude_id is not None:
        stmt = stmt.where(WarehouseKey.id != exclude_id)
    other = db.scalar(stmt)
    if other:
        raise HTTPException(
            status.HTTP_409_CONFLICT, f"Registry no. {registry_no} is already '{other.label}'"
        )


@router.get("")
def list_keys(
    warehouse_id: int | None = None,
    user: User = Depends(inventory_view),
    db: Session = Depends(get_db),
):
    stmt = (
        select(WarehouseKey)
        .options(selectinload(WarehouseKey.warehouse))
        .order_by(WarehouseKey.registry_no.is_(None), WarehouseKey.registry_no, WarehouseKey.label, WarehouseKey.id)
    )
    if warehouse_id is not None:
        stmt = stmt.where(WarehouseKey.warehouse_id == warehouse_id)
    return ok([_serialize(db, k) for k in db.scalars(stmt).all()])


@router.post("", status_code=status.HTTP_201_CREATED)
def create_key(body: KeyIn, user: User = Depends(inventory_manage), db: Session = Depends(get_db)):
    if body.warehouse_id is not None and db.get(Warehouse, body.warehouse_id) is None:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Unknown warehouse")
    _check_registry_no(db, body.registry_no)
    key = WarehouseKey(**body.model_dump())
    db.add(key)
    db.flush()
    if key.site:
        _check_listed(db, Site.name, key.site, "site")
    log_action(db, user.id, "create_key", "key", key.id)
    db.commit()
    return ok(_serialize(db, _get_key(db, key.id)))


@router.put("/{key_id}")
def update_key(
    key_id: int, body: KeyIn, user: User = Depends(inventory_manage), db: Session = Depends(get_db)
):
    key = _get_key(db, key_id)
    if body.warehouse_id is not None and db.get(Warehouse, body.warehouse_id) is None:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Unknown warehouse")
    _check_registry_no(db, body.registry_no, exclude_id=key.id)
    site_changed = body.site != key.site
    for field, value in body.model_dump().items():
        setattr(key, field, value)
    db.flush()
    if site_changed and key.site:
        _check_listed(db, Site.name, key.site, "site")
    log_action(db, user.id, "update_key", "key", key.id)
    db.commit()
    return ok(_serialize(db, _get_key(db, key.id)))


@router.delete("/{key_id}")
def delete_key(
    key_id: int, user: User = Depends(inventory_manage), db: Session = Depends(get_db)
):
    key = _get_key(db, key_id)
    open_issue = db.scalar(
        select(KeyIssue).where(KeyIssue.key_id == key_id, KeyIssue.returned_at.is_(None))
    )
    if open_issue:
        raise HTTPException(status.HTTP_409_CONFLICT, "This key is still issued. Return it first")
    log_action(db, user.id, "delete_key", "key", key.id, {"label": key.label})
    db.delete(key)
    db.commit()
    return ok()


@router.post("/{key_id}/issue", status_code=status.HTTP_201_CREATED)
def issue_key(
    key_id: int,
    body: KeyIssueIn,
    user: User = Depends(inventory_manage),
    db: Session = Depends(get_db),
):
    key = _get_key(db, key_id)
    open_count = len(
        db.scalars(
            select(KeyIssue).where(KeyIssue.key_id == key_id, KeyIssue.returned_at.is_(None))
        ).all()
    )
    if open_count >= key.copies:
        raise HTTPException(
            status.HTTP_409_CONFLICT, "Every copy of this key is issued. Return one first"
        )
    issue = KeyIssue(key_id=key.id, holder=body.holder, issued_by_id=user.id, due_back=body.due_back)
    db.add(issue)
    log_action(db, user.id, "issue_key", "key", key.id, {"holder": body.holder})
    db.commit()
    due = f", due back {body.due_back}" if body.due_back else ""
    post_event(
        "key_issued",
        f"{_key_name(key)} issued to {body.holder} by {user.full_name}{due}",
        {"key_id": key.id, "registry_no": key.registry_no, "label": key.label,
         "holder": body.holder, "issued_by": user.full_name,
         "due_back": body.due_back.isoformat() if body.due_back else None},
    )
    return ok(_serialize(db, _get_key(db, key.id)))


@router.post("/issues/{issue_id}/return")
def return_key(
    issue_id: int, user: User = Depends(inventory_manage), db: Session = Depends(get_db)
):
    issue = db.get(KeyIssue, issue_id)
    if issue is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Key issue not found")
    if issue.returned_at is not None:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Key already returned")
    issue.returned_at = datetime.now(timezone.utc)
    log_action(db, user.id, "return_key", "key", issue.key_id)
    db.commit()
    key = _get_key(db, issue.key_id)
    post_event(
        "key_returned",
        f"{_key_name(key)} returned by {issue.holder} (logged by {user.full_name})",
        {"key_id": key.id, "registry_no": key.registry_no, "label": key.label,
         "holder": issue.holder, "logged_by": user.full_name},
    )
    return ok(_serialize(db, key))
