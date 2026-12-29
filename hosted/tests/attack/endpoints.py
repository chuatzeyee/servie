"""Every endpoint of the function with what it takes: the generated contract, and the few that only the
hosted edition has (endpoints.ts of modules/organisations, modules/ai and modules/ticket_import)."""

from __future__ import annotations

import json
import re
from collections.abc import Iterator

from harness.client import CONTRACT
from harness.stack import FUNCTION_DIR
from report import ported

MODELS = json.loads((FUNCTION_DIR / "contract/models.json").read_text("utf-8"))
_TEXT = "\n".join((FUNCTION_DIR / f"modules/{name}/endpoints.ts").read_text("utf-8").split("satisfies")[0] for name in ("organisations", "ai", "ticket_import"))
OWN = {
    key: {
        "access": json.loads(re.search(r'access: ("[^"]+"|\[\[.*?\]\])', entry)[1]),
        "path": dict.fromkeys(re.findall(r"\{(\w+)", key), {}),
        "query": {},
        "body": re.search(r'body: \{ json: .*?name: "(\w+)"', entry) and {"own": True},
    }
    for key, entry in re.findall(r'^  "([A-Z]+ /api/[^"]+)": (\{.*?\}),$', _TEXT, re.M | re.S)
}
ALL = {key: entry for key, entry in {**OWN, **CONTRACT}.items() if "left_out" not in entry}
PORTED = ported(CONTRACT) | set(OWN)
PUBLIC = [key for key, entry in ALL.items() if entry["access"] == "public"]
SIGNED_IN = [key for key in ALL if key not in PUBLIC]
# for any Google account, in an organisation or not
ACCOUNT = [key for key in SIGNED_IN if ALL[key]["access"] == "account"]
MEMBERS = [key for key in SIGNED_IN if key not in ACCOUNT]

LOOKS_LIKE_ONE = re.compile(r"(^|_)ids?$")
# whole numbers in a query that count something
COUNTS = {"limit", "page", "days", "weeks", "months", "offset", "year", "month"}


def _names(node: object) -> Iterator[str]:
    """The names of all fields of a body, through the models that it holds."""
    if isinstance(node, list):
        for item in node:
            yield from _names(item)
    elif isinstance(node, dict):
        if node.get("t") == "model":
            for name, field in MODELS[node["name"]]["fields"].items():
                yield name
                yield from _names(field)
        else:
            for item in node.values():
                yield from _names(item)


def _holds(node: object, kind: str) -> bool:
    return isinstance(node, dict) and (node.get("t") == kind or any(_holds(item, kind) for item in node.values()))


def body_identifiers(key: str) -> set[str]:
    return {name for name in _names(ALL[key].get("body")) if LOOKS_LIKE_ONE.search(name)}


def query_identifiers(key: str) -> set[str]:
    return {name for name, node in ALL[key]["query"].items() if LOOKS_LIKE_ONE.search(name) or (_holds(node, "int") and name not in COUNTS)}


def names_in(value: object) -> set[str]:
    """The names at any depth of a body that a case sends."""
    if isinstance(value, dict):
        return set(value) | {name for item in value.values() for name in names_in(item)}
    return {name for item in value for name in names_in(item)} if isinstance(value, list) else set()


def path_of(key: str, ids: dict) -> str:
    """The path with these identifiers, and 1 for one that is not known."""
    return re.sub(r"\{(\w+)(?::path)?\}", lambda match: str(ids.get(match[1], 1)), key.split(" ")[1])
