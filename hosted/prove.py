#!/usr/bin/env python3
"""Runs the public Python tests against the function of a local stack.

    prove.py                      every public test file
    prove.py settings org_profile the files test_settings.py and test_org_profile.py
    prove.py own                  hosted/tests: what only the hosted edition has
    prove.py tasks -n 4 -k tag -x anything after the names goes to pytest; -n 4 runs four processes

SERVIE_STACK names the stack (hosted/stack.py up <name>); it is `main` otherwise.
"""

from __future__ import annotations

import os
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
BACKEND = HERE.parent / "backend"
ALLOWED = HERE.parent / "publish/allow.txt"


def public_tests() -> list[str]:
    """The test files that are published: those that the export names, or all where there is no export."""
    if not ALLOWED.exists():
        return sorted(str(p) for p in (BACKEND / "tests").glob("test_*.py"))
    names = re.findall(r"^backend/(tests/test_\w+\.py)$", ALLOWED.read_text("utf-8"), re.M)
    return sorted(str(BACKEND / name) for name in names)


def path_of(name: str, public: list[str]) -> str:
    if name == "own":
        return str(HERE / "tests")
    path = str(BACKEND / "tests" / f"test_{name.removeprefix('test_').removesuffix('.py')}.py")
    if path not in public:
        sys.exit(f"{name} is not a public test file")
    return path


def main() -> None:
    given = sys.argv[1:]
    if {"-h", "--help"} & set(given):
        sys.exit(__doc__)
    cut = next((at for at, word in enumerate(given) if word.startswith("-")), len(given))
    public = public_tests()
    files = [path_of(name, public) for name in given[:cut]] or public
    os.environ["PYTHONPATH"] = f"{HERE}{os.pathsep}{BACKEND}"
    os.execv(sys.executable, [sys.executable, "-m", "pytest", "-c", str(HERE / "harness/pytest.ini"),
                              f"--rootdir={HERE.parent}", *files, *given[cut:]])


if __name__ == "__main__":
    main()
