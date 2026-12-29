"""The endpoints as a page to read: hosted/ENDPOINTS.md (written by emit_contract.py)."""

from __future__ import annotations

HEAD = """# Endpoints

Written by `hosted/tools/emit_contract.py` from the self-hosted server. Which of them are ported so
far is not here but in `hosted/report.py`, so that nobody edits this file.

Access is a module and the least level that is enough. "Signed in" is anybody in the organisation:
what they see may still depend on their access. "Public" needs no sign-in.
"""
WORDS = {"public": "Public", "signed-in": "Signed in"}


def access_text(access) -> str:
    return WORDS.get(access) if isinstance(access, str) else " or ".join(f"{module}: {level}" for module, level in access)


def page(endpoints: dict[str, dict]) -> str:
    by_module: dict[str, list[tuple[str, dict]]] = {}
    for key, entry in endpoints.items():
        by_module.setdefault(entry["module"], []).append((key, entry))
    parts = [HEAD]
    for module, found in sorted(by_module.items()):
        parts.append(f"## {module}\n\n| Method | Path | Access | Limit | |\n| --- | --- | --- | --- | --- |")
        for key, entry in found:
            method, path = key.split(" ")
            note = f"Left out. {entry['left_out']}" if "left_out" in entry else ""
            parts.append(f"| {method} | `{path}` | {access_text(entry['access'])} | {entry.get('limit', '')} | {note} |")
        parts.append("")
    return "\n".join(parts).rstrip() + "\n"
