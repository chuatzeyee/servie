"""The words and lists that an installation may have of its own.

An installation may add its own values in a package `app/private/`, under the
names of `app/starter.py`. Without it, or when `SVCLAND_PACK=starter` is set,
`value()` gives the starter values. An error raised *inside*
`app/private` (a broken module, not a missing one) is never swallowed: it
must stop startup rather than silently seed the starter values.
"""

import importlib
import os
from types import ModuleType
from typing import Any

from app import starter

# Names both `starter.py` and `app/private/__init__.py` must define.
NAMES = (
    "WAREHOUSES",
    "KEY_REGISTRY",
    "JOB_TITLES",
    "TEAMS",
    "ORG_DEFAULTS",
    "LOGOS",
    "NETWORKS",
    "SITES",
    "TASK_CATEGORIES",
    "DEFAULT_RULES",
    "RETIRED_DEFAULTS",
    "TOPIC_FAMILIES",
    "CONTEXT_TOPICS",
    "CONTEXT_CATEGORY_WORDS",
    "CATEGORY_FAMILIES",
    "GROUP_RULES",
    "TICKET_WORDS",
    "WEEKLY_EMAIL",
    "SAMPLE_DATA",
    "PAGE_WORDS",
    "REQUEST_EXAMPLES",
    "PASSWORD_PREFIX",
    "INCIDENT_TYPE_FIELD",
    "APPROVAL_OPTIONAL",
    "KNOWLEDGE_BASES",
    "STAFF_KNOWLEDGE_BASE",
    "PERSONAL_DATA",
    "ACCOUNT_DOMAINS",
    "NOT_PEOPLE",
    "APP_STOP_WORDS",
    "EXCLUDED_AT_FIRST",
)


def _load_private():
    """Import `app.private`, returning `None` only when that exact package is
    absent. Any other failure — a typo'd import inside it, a syntax error, a
    missing dependency it needs — propagates instead of being mistaken for
    "no private pack"."""
    try:
        return importlib.import_module("app.private")
    except ModuleNotFoundError as exc:
        if exc.name == "app.private":
            return None
        raise


private = _load_private()


def source() -> ModuleType:
    """The module whose values are used."""
    return private if private is not None and os.environ.get("SVCLAND_PACK") != "starter" else starter


def earlier_names() -> dict[str, dict]:
    """What this installation's database called things before (app.migrations), whichever values are used."""
    return getattr(private, "EARLIER_NAMES", {})


def value(name: str) -> Any:
    if name not in NAMES:
        raise KeyError(name)
    return getattr(source(), name)
