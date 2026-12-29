#!/usr/bin/env python3
"""Reads the self-hosted server's API and writes what the function answers to:

    functions/servie/contract/endpoints.json   each endpoint: its access, its limit, what it takes
    functions/servie/contract/models.json      the bodies' models
    functions/servie/contract/types.ts         the same as TypeScript types
    ENDPOINTS.md                               the endpoints, to read
    functions/servie/contract/values.json      lists and starter values that the modules use
    functions/servie/contract/tickets.json     the same for tickets (ticket_values.py)

    emit_contract.py [--check]
"""

from __future__ import annotations

import json
from typing import Any

import public_app
from endpoint_list import page
from output import emit
from schema_nodes import Nodes, ts_fields, ts_type

from fastapi.dependencies.utils import get_flat_dependant
from fastapi.routing import APIRoute
from zoneinfo import available_timezones

from app import pack
from app.access import ALWAYS_ON, DEFAULT_JOINER, MODULES, ROLE_PROFILE, SCOPED, SEED_PROFILES
from app.app_settings import SETTINGS_KEYS
from app.deps import get_current_user
from app.main import create_app
from left_out import ACCESS, LEFT_OUT, PUBLIC
from ticket_values import ticket_values

OUT = public_app.HOSTED / "supabase/functions/servie/contract"
GENERATED = "// Written by hosted/tools/emit_contract.py. Change the self-hosted server, not this file.\n"


def routes_of(routes: list) -> list[APIRoute]:
    found = []
    for route in routes:
        if isinstance(route, APIRoute):
            found.append(route)
        elif hasattr(route, "original_router"):  # FastAPI keeps an included router whole
            found += routes_of(route.original_router.routes)
    return found


def _calls(dependant) -> list:
    return [dependant.call, *(c for d in dependant.dependencies for c in _calls(d))]


def _needs(dependant) -> list[list[str]] | None:
    """What app.access.require_access asks for: any one of these is enough."""
    for call in _calls(dependant):
        names = getattr(getattr(call, "__code__", None), "co_freevars", ())
        if "needs" in names and call.__module__ == "app.access":
            needs = call.__closure__[names.index("needs")].cell_contents
            return [[module, level.name] for module, level in needs]
    return None


def _params(nodes: Nodes, params: list) -> dict[str, dict]:
    return {p.alias: nodes.node(p._type_adapter.core_schema, {}) for p in params}


def _body(nodes: Nodes, dependant) -> dict | None:
    params = dependant.body_params
    if not params:
        return None
    if type(params[0].field_info).__name__ in ("Form", "File"):
        return {"form": _params(nodes, params)}
    if len(params) > 1:
        raise ValueError("two bodies")
    return {"json": nodes.node(params[0]._type_adapter.core_schema, {})}


def _limit(app, endpoint) -> str | None:
    limits = app.state.limiter._route_limits.get(f"{endpoint.__module__}.{endpoint.__name__}", [])
    if not limits:
        return None
    item = limits[0].limit
    return f"{item.amount}/{item.GRANULARITY.name}" if item.multiples == 1 else str(item)


def endpoints(nodes: Nodes) -> dict[str, dict[str, Any]]:
    app = create_app()
    found = {}
    for route in routes_of(app.routes):
        [method] = route.methods
        flat = get_flat_dependant(route.dependant)
        key = f"{method} {route.path}"
        needs = _needs(route.dependant)
        signed_in = get_current_user in _calls(route.dependant)
        entry = {
            "module": route.endpoint.__module__.removeprefix("app.").removeprefix("routes."),
            "access": ACCESS.get(key) or needs or ("signed-in" if signed_in else "public"),
            "status": route.status_code or 200,
            "limit": _limit(app, route.endpoint),
            "path": _params(nodes, flat.path_params),
            "query": _params(nodes, flat.query_params),
            "body": _body(nodes, flat),
            "left_out": LEFT_OUT.get(key),
        }
        if entry["access"] == "public" and key not in PUBLIC and key not in LEFT_OUT:
            raise ValueError(f"{key} answers without a sign-in, and left_out.py does not say that it may")
        found[key] = {k: v for k, v in entry.items() if v is not None}
    unknown = LEFT_OUT.keys() - found.keys()
    if unknown:
        raise ValueError(f"left_out.py names endpoints that do not exist: {sorted(unknown)}")
    return found


def types(nodes: Nodes, found: dict) -> str:
    lines = [GENERATED, "export type Nothing = Record<string, never>;"]
    for name, model in sorted(nodes.models.items()):
        # a field left out of a PATCH is undefined; any other has its default by then
        optional = "Partial<" if name.endswith("Patch") else ""
        lines.append(f"export type {name} = {optional}{ts_fields(model['fields'])}{'>' if optional else ''};")
    lines.append("\nexport interface Inputs {")
    for key, entry in found.items():
        body = entry.get("body")
        kind = "undefined" if not body else ts_type(body["json"]) if "json" in body else ts_fields(body["form"])
        lines.append(f'  "{key}": {{ path: {ts_fields(entry["path"])}; query: {ts_fields(entry["query"])}; body: {kind} }};')
    lines.append("}\n")
    lines.append(f"export type Module = {' | '.join(json.dumps(m) for m in MODULES)};")
    return "\n".join(lines) + "\n"


def values() -> dict[str, Any]:
    """What the modules share with the Python: read it from here, never write it again."""
    names = ("ORG_DEFAULTS", "PAGE_WORDS", "REQUEST_EXAMPLES", "TICKET_WORDS", "INCIDENT_TYPE_FIELD",
             "APPROVAL_OPTIONAL", "CONTEXT_TOPICS", "TOPIC_FAMILIES", "CATEGORY_FAMILIES", "WEEKLY_EMAIL")
    return {
        "modules": MODULES,
        "always_on": sorted(ALWAYS_ON),
        "scoped": sorted(SCOPED),
        "default_joiner": DEFAULT_JOINER,
        "role_profile": {role.value: name for role, name in ROLE_PROFILE.items()},
        "seed_profiles": {
            name: {m: {"level": g.level.name, "scope": g.scope.value if g.scope else None} for m, g in grants.items()}
            for name, grants in SEED_PROFILES.items()
        },
        "settings_keys": SETTINGS_KEYS,
        "timezones": sorted(z for z in available_timezones() if z not in ("localtime", "Factory")),
        **{name.lower(): pack.value(name) for name in names},
    }


def as_json(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, indent=1) + "\n"


if __name__ == "__main__":
    nodes = Nodes()
    found = endpoints(nodes)
    emit({
        OUT / "endpoints.json": as_json(found),
        OUT / "models.json": as_json(dict(sorted(nodes.models.items()))),
        OUT / "types.ts": types(nodes, found),
        OUT / "values.json": as_json(values()),
        OUT / "tickets.json": as_json(ticket_values()),
        public_app.HOSTED / "ENDPOINTS.md": page(found),
    })
