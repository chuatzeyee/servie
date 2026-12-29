#!/usr/bin/env python3
"""How far the port is: for each module the endpoints that are ported, and what the last run of its
tests said (hosted/prove.py keeps it in .local/proof.json).

    report.py            the table
    report.py missing    the endpoints that are not ported yet, by module
"""

from __future__ import annotations

import json
import re
import sys
from collections import defaultdict
from pathlib import Path

HERE = Path(__file__).resolve().parent
FUNCTION = HERE / "supabase/functions/servie"
RESULTS = HERE / ".local/proof.json"
KINDS = ("passed", "failed", "waits", "left out", "skipped", "in process")


def endpoints() -> dict[str, dict]:
    return json.loads((FUNCTION / "contract/endpoints.json").read_text("utf-8"))


def ported(all_endpoints: dict[str, dict]) -> set[str]:
    """The keys of the modules' routes objects."""
    text = "\n".join(p.read_text("utf-8") for p in (FUNCTION / "modules").glob("*/*.ts"))
    return {key for key in re.findall(r'^  "((?:GET|POST|PUT|PATCH|DELETE) /api/[^"]+)": ', text, re.M) if key in all_endpoints}


def main() -> None:
    every, by_module = endpoints(), defaultdict(list)
    done = ported(every)
    for key, entry in every.items():
        by_module[entry["module"]].append(key)
    if "missing" in sys.argv:
        for module, keys in sorted(by_module.items()):
            for key in (k for k in keys if k not in done and "left_out" not in every[k]):
                print(f"{module:20} {key}")
        return
    print(f"{'module':22}{'endpoints':>10}{'left out':>10}{'ported':>8}")
    for module, keys in sorted(by_module.items()):
        out = [k for k in keys if "left_out" in every[k]]
        print(f"{module:22}{len(keys):>10}{len(out) or '':>10}{len(done & set(keys)):>8}")
    wanted = [k for k in every if "left_out" not in every[k]]
    print(f"\n{len(done)} of {len(wanted)} endpoints ported\n")
    if RESULTS.exists():
        results = json.loads(RESULTS.read_text())
        print(f"{'tests':38}" + "".join(f"{kind:>11}" for kind in KINDS))
        for name, counts in sorted(results.items()):
            print(f"{name:38}" + "".join(f"{counts.get(kind) or '':>11}" for kind in KINDS))
        print(f"{'':38}" + "".join(f"{sum(c.get(kind, 0) for c in results.values()):>11}" for kind in KINDS))


if __name__ == "__main__":
    main()
