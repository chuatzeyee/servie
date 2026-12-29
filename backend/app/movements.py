from sqlalchemy.orm import Session

from app.models import AssetMovement, MovementKind


def record_movement(
    db: Session,
    asset_id: int,
    kind: MovementKind,
    actor_id: int | None,
    from_value: str = "",
    to_value: str = "",
    note: str = "",
) -> None:
    db.add(
        AssetMovement(
            asset_id=asset_id,
            kind=kind,
            actor_id=actor_id,
            from_value=from_value[:200],
            to_value=to_value[:200],
            note=note[:300],
        )
    )
