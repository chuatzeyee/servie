"""The tests that cannot say anything about the function, each with its reason: one file for each test
file, harness/skips/<test file>.txt, with a line `test_name: reason` for each test,
or `*: reason` for all of them."""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path

HERE = Path(__file__).resolve().parent / "skips"


@lru_cache(maxsize=None)
def reasons(test_file: str) -> dict[str, str]:
    path = HERE / f"{Path(test_file).stem}.txt"
    if not path.exists():
        return {}
    lines = [line for line in path.read_text("utf-8").splitlines() if line.strip() and not line.startswith("#")]
    found = {}
    for line in lines:
        name, _, reason = line.partition(":")
        if not reason.strip():
            raise ValueError(f"{path.name}: {name} has no reason")
        found[name.strip()] = reason.strip()
    return found
