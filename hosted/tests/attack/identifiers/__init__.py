"""What each module has that another organisation must not reach: one file for each module of the
function, `identifiers/<module>.py`, with these names, each only where it is needed.

    def rows(db, admin, mark) -> dict:
        '''Adds rows of the module, through SQLAlchemy, to the organisation of `admin`, with `mark` in a
        text of each, and returns their numbers under the names of the path's parameters.'''

    BODIES = {"POST /api/org/roles": lambda ids: {"team_id": ids["team_id"], "name": "x"}}
        '''A body for each endpoint that takes one, with identifiers wherever it can hold them. It has to be
        one that is accepted when the identifiers are the caller's own: the suite tries that too.'''

    QUERY = {"GET /api/access/history": lambda ids: {"user_id": ids["user_id"]}}
        '''The query's identifiers.'''

    ANSWERED = {"POST /api/notifications/{notification_id}/read": "why it does not refuse"}
        '''Endpoints that answer another organisation's identifier as they do an unknown one of their own,
        without refusing. That nothing is changed or shown is checked all the same.'''

    NOT_IDENTIFIERS = {"GET /api/tasks": {"some_number": "why it names no row"}}
        '''Fields that look like identifiers and are none.'''

Nothing else is needed: the suite takes the endpoints from the contract, finds these files by itself,
and fails for a ported endpoint that takes an identifier or a body and has none here."""

from __future__ import annotations

from importlib import import_module
from pathlib import Path

MODULES = {path.stem: import_module(f"{__name__}.{path.stem}") for path in sorted(Path(__file__).parent.glob("[a-z]*.py"))}


def merged(name: str) -> dict:
    return {key: value for module in MODULES.values() for key, value in getattr(module, name, {}).items()}


BODIES, QUERY, ANSWERED, NOT_IDENTIFIERS = (merged(name) for name in ("BODIES", "QUERY", "ANSWERED", "NOT_IDENTIFIERS"))


def rows(db, admin, mark: str) -> dict:
    ids: dict = {}
    for name, module in MODULES.items():
        for key, value in (module.rows(db, admin, mark) if hasattr(module, "rows") else {}).items():
            if key in ids:
                raise ValueError(f"identifiers/{name}.py: {key} is given by another module too")
            ids[key] = value
    db.commit()
    return ids
