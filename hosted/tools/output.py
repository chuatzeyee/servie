"""How every generator writes its file, or with --check only says whether it is up to date."""

from __future__ import annotations

import sys
from pathlib import Path


def emit(files: dict[Path, str]) -> None:
    stale = [path for path, text in files.items() if not path.exists() or path.read_text("utf-8") != text]
    if "--check" in sys.argv:
        for path in stale:
            print(f"out of date: {path}", file=sys.stderr)
        sys.exit(1 if stale else 0)
    for path in stale:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(files[path], "utf-8")
    print(f"{len(stale)} of {len(files)} files written")
