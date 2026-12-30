import re
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.access import Level, require_access
from app.audit import log_action
from app.db import get_db
from app.envelope import ok
from app.models import Asset, MovementKind, StocktakeRecord, StocktakeSession, User, Warehouse
from app.movements import record_movement
from app.webhook import post_event
from app.schemas import AssetOut, SessionIn, SessionOut, SightIn, SightOut, VarianceOut

router = APIRouter(prefix="/api/stocktake", tags=["stocktake"])

stocktake_view = require_access("stocktake", Level.view)
stocktake_edit = require_access("stocktake", Level.edit)


def _digits(s: str) -> str:
    return re.sub(r"\D", "", s)


def _norm(s: str) -> str:
    return re.sub(r"[\s\-_/.]", "", s).lower()


def match_asset(heard: str, assets: list[Asset]) -> tuple[Asset | None, list[Asset]]:
    """Fuzzy-match a spoken/typed inventory number against warehouse assets.

    Tiers: exact -> normalized (case/space/punct-insensitive) -> digits-only.
    Returns (match, candidates). Single digits-only hit is a match; multiple
    hits are returned as candidates for the assistant to pick.
    """
    heard_clean = heard.strip()
    for a in assets:
        if a.inventory_number == heard_clean:
            return a, []
    norm = _norm(heard_clean)
    if norm:
        hits = [a for a in assets if _norm(a.inventory_number) == norm]
        if len(hits) == 1:
            return hits[0], []
        if len(hits) > 1:
            return None, hits
    digits = _digits(heard_clean)
    if len(digits) >= 4:
        hits = [a for a in assets if _digits(a.inventory_number) == digits]
        if len(hits) == 1:
            return hits[0], []
        if len(hits) > 1:
            return None, hits
        # last tier: digits as suffix (assistants often read only the number part)
        hits = [a for a in assets if _digits(a.inventory_number).endswith(digits)]
        if len(hits) == 1:
            return hits[0], []
        return None, hits[:5]
    return None, []


def _get_session(db: Session, session_id: int) -> StocktakeSession:
    session = db.scalar(
        select(StocktakeSession)
        .where(StocktakeSession.id == session_id)
        .options(selectinload(StocktakeSession.warehouse))
    )
    if session is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Stocktake session not found")
    return session


@router.get("/sessions")
def list_sessions(user: User = Depends(stocktake_view), db: Session = Depends(get_db)):
    rows = db.scalars(
        select(StocktakeSession)
        .options(selectinload(StocktakeSession.warehouse))
        .order_by(StocktakeSession.started_at.desc())
    ).all()
    return ok([SessionOut.model_validate(s).model_dump() for s in rows])


@router.post("/sessions", status_code=status.HTTP_201_CREATED)
def start_session(
    body: SessionIn, user: User = Depends(stocktake_edit), db: Session = Depends(get_db)
):
    if db.get(Warehouse, body.warehouse_id) is None:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Unknown warehouse")
    open_session = db.scalar(
        select(StocktakeSession).where(
            StocktakeSession.warehouse_id == body.warehouse_id,
            StocktakeSession.closed_at.is_(None),
        )
    )
    if open_session:
        raise HTTPException(
            status.HTTP_409_CONFLICT, "A stocktake is already open for this warehouse. Finish it first"
        )
    session = StocktakeSession(
        warehouse_id=body.warehouse_id, quarter=body.quarter, started_by_id=user.id
    )
    db.add(session)
    db.flush()
    log_action(db, user.id, "start_stocktake", "stocktake", session.id, {"quarter": body.quarter})
    db.commit()
    return ok(SessionOut.model_validate(_get_session(db, session.id)).model_dump())


@router.post("/sessions/{session_id}/sight")
def sight(
    session_id: int,
    body: SightIn,
    user: User = Depends(stocktake_edit),
    db: Session = Depends(get_db),
):
    session = _get_session(db, session_id)
    if session.closed_at is not None:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "This stocktake is closed. Start a new one to count again")
    assets = db.scalars(
        select(Asset)
        .where(Asset.warehouse_id == session.warehouse_id)
        .options(selectinload(Asset.warehouse))
        .order_by(Asset.id)
    ).all()
    matched, candidates = match_asset(body.heard, assets)
    if matched is None:
        return ok(
            SightOut(
                matched=False,
                candidates=[AssetOut.model_validate(a) for a in candidates],
            ).model_dump()
        )
    existing = db.scalar(
        select(StocktakeRecord).where(
            StocktakeRecord.session_id == session.id,
            StocktakeRecord.asset_id == matched.id,
        )
    )
    if existing:
        return ok(
            SightOut(
                matched=True, asset=AssetOut.model_validate(matched), already_sighted=True
            ).model_dump()
        )
    db.add(
        StocktakeRecord(
            session_id=session.id, asset_id=matched.id, method=body.method, raw_heard=body.heard
        )
    )
    record_movement(
        db, matched.id, MovementKind.sighted, user.id,
        to_value=session.warehouse.name, note=f"stocktake {session.quarter}",
    )
    db.commit()
    return ok(SightOut(matched=True, asset=AssetOut.model_validate(matched)).model_dump())


@router.get("/sessions/{session_id}/variance")
def variance(
    session_id: int,
    user: User = Depends(stocktake_view),
    db: Session = Depends(get_db),
):
    session = _get_session(db, session_id)
    expected = db.scalars(
        select(Asset)
        .where(Asset.warehouse_id == session.warehouse_id)
        .options(selectinload(Asset.warehouse))
        .order_by(Asset.inventory_number)
    ).all()
    sighted_ids = set(
        db.scalars(
            select(StocktakeRecord.asset_id).where(StocktakeRecord.session_id == session.id)
        ).all()
    )
    sighted = [a for a in expected if a.id in sighted_ids]
    missing = [a for a in expected if a.id not in sighted_ids]
    return ok(
        VarianceOut(
            sighted=[AssetOut.model_validate(a) for a in sighted],
            missing=[AssetOut.model_validate(a) for a in missing],
            total_expected=len(expected),
            total_sighted=len(sighted),
        ).model_dump()
    )


@router.post("/sessions/{session_id}/close")
def close_session(
    session_id: int,
    user: User = Depends(stocktake_edit),
    db: Session = Depends(get_db),
):
    session = _get_session(db, session_id)
    if session.closed_at is not None:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "This stocktake is already closed")
    session.closed_at = datetime.now(timezone.utc)
    log_action(db, user.id, "close_stocktake", "stocktake", session.id)
    db.commit()
    expected = db.scalars(
        select(Asset).where(Asset.warehouse_id == session.warehouse_id).order_by(Asset.id)
    ).all()
    sighted_ids = set(
        db.scalars(
            select(StocktakeRecord.asset_id).where(StocktakeRecord.session_id == session.id)
        ).all()
    )
    missing = [a.inventory_number for a in expected if a.id not in sighted_ids]
    post_event(
        "stocktake_closed",
        f"Stocktake {session.quarter} at {session.warehouse.name} closed by "
        f"{user.full_name}: {len(sighted_ids)}/{len(expected)} sighted"
        + (f", missing: {', '.join(missing[:10])}" if missing else ", all accounted for"),
        {"warehouse": session.warehouse.name, "quarter": session.quarter,
         "sighted": len(sighted_ids), "expected": len(expected), "missing": missing},
    )
    return ok(SessionOut.model_validate(_get_session(db, session.id)).model_dump())
