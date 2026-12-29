"""The self-hosted application as the published edition has it: no optional modules, the starter values.

Import this before anything of `app`. In the public repository those modules are not there; in the
private one they are hidden here, so that what is generated is the same in both.
"""

from __future__ import annotations

import importlib.util
import logging
import os
import sys
from pathlib import Path

HOSTED = Path(__file__).resolve().parent.parent
ROOT = HOSTED.parent
BACKEND = ROOT / "backend"
HIDDEN = frozenset({"app.optional_modules", "tests.optional_modules"})

_find_spec = importlib.util.find_spec


def _public_find_spec(name: str, package: str | None = None):
    return None if name in HIDDEN else _find_spec(name, package)


def prepare() -> None:
    os.environ["DATABASE_URL"] = "sqlite://"
    os.environ["SVCLAND_PACK"] = "starter"
    os.environ.setdefault("SECRET_KEY", "only-for-the-generators-and-the-tests")
    importlib.util.find_spec = _public_find_spec
    if str(BACKEND) not in sys.path:
        sys.path.insert(0, str(BACKEND))
    logging.getLogger("app.first_start").setLevel(logging.ERROR)


prepare()
