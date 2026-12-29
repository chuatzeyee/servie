"""Modules whose files may be absent. `app/optional_modules.py`, where there is one, lists them.

Shared code reaches these modules only through here, and finds nothing where they are absent. A
module is absent when none of its route files exist. Where any does, all of the module is imported,
and an error in it, or a file missing from it, stops startup as anywhere else.
"""

from __future__ import annotations

from collections.abc import Callable
from importlib import import_module
from importlib.util import find_spec

from fastapi import APIRouter
from sqlalchemy import Engine

_LIST = "app.optional_modules"
_list = import_module(_LIST) if find_spec(_LIST) else None

# each module's key in app.access.MODULES, with its route files
ROUTES: dict[str, tuple[str, ...]] = getattr(_list, "ROUTES", {})
# the optional modules that Admin shows after a shared one
AFTER: dict[str, tuple[str, ...]] = getattr(_list, "AFTER", {})
LABELS: dict[str, str] = getattr(_list, "LABELS", {})
# hidden from everyone but administrators until a profile says otherwise
MANAGERS_ONLY: frozenset[str] = getattr(_list, "MANAGERS_ONLY", frozenset())


def modules() -> frozenset[str]:
    """The optional modules this tree has."""
    return frozenset(module for module, files in ROUTES.items() if any(map(find_spec, files)))


def routers() -> list[APIRouter]:
    """Their routers. Importing them also registers their tables."""
    present = modules()
    return [import_module(name).router for module, files in ROUTES.items() if module in present for name in files]


def added_columns() -> tuple[dict, dict]:
    """For app.migrations' first migration: columns added to their tables before it, indexed and plain."""
    return _list.added_columns(modules()) if _list else ({}, {})


def repairs() -> list[Callable[[Engine], None]]:
    """What may change an up to date database at startup, before anything reads it."""
    return _list.repairs() if _list else []


def warm_ups() -> list[Callable[[], None]]:
    """What to compute at startup and each night, after the ticket insights."""
    return _list.warm_ups(modules()) if _list else []


def own_limit_paths() -> frozenset[str]:
    """Uploads that stop by themselves at a limit of their own (app.body_limit)."""
    return _list.own_limit_paths(modules()) if _list else frozenset()


def ticket_system_paths() -> frozenset[str]:
    """Paths called from the ticket system's own page, which must be able to read a refusal too."""
    return _list.ticket_system_paths(modules()) if _list else frozenset()
