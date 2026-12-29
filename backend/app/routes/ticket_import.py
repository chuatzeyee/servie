"""Before an import: the systems to choose from, and what a file holds (app.ticket_import). The
import itself is POST /api/tickets/upload with the match confirmed."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Form, Request, UploadFile
from sqlalchemy.orm import Session

from app.access import Level, require_access
from app.db import get_db
from app.envelope import ok
from app.models import User
from app.sheets import in_turn
from app.ticket_import import inspect, known_system, read_blob
from app.ticket_presets import PRESETS

router = APIRouter(prefix="/api/tickets/import", tags=["tickets"])

tickets_edit = require_access("tickets", Level.edit)  # what uploading needs


@router.get("/systems")
def systems(user: User = Depends(tickets_edit)) -> dict:
    return ok([{"key": p.key, "name": p.name, "logo": p.logo} for p in PRESETS.values()])


@router.post("/inspect")
async def inspect_file(
    request: Request, file: UploadFile, system: str = Form(), user: User = Depends(tickets_edit), db: Session = Depends(get_db)
) -> dict:
    known_system(system)
    return ok(await in_turn(lambda stop: inspect(db, read_blob(file), file.filename or "", system, stop), db, request))
