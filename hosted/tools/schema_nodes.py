"""Pydantic's own description of a type (its core schema), as the small nodes that the function's
validator reads (functions/servie/shared/validate.ts), and as TypeScript types."""

from __future__ import annotations

from typing import Any

from pydantic_core import PydanticUndefined, to_jsonable_python

LIMITS = {
    "str": ("min_length", "max_length", "pattern", "strip_whitespace"),
    "int": ("ge", "le"),
    "bool": (), "date": (),
}
KNOWN = {"definitions", "definition-ref", "nullable", "default", "list", "dict", "enum", "literal", "model",
         "function-after", "function-before", "function-plain"}


class Nodes:
    """Collects the models that the nodes name."""

    def __init__(self) -> None:
        self.models: dict[str, dict] = {}

    def node(self, schema: dict, defs: dict[str, dict]) -> dict[str, Any]:
        kind = schema["type"]
        if kind in LIMITS:
            if schema.keys() & {"gt", "lt", "multiple_of", "strict"}:
                raise ValueError(f"a limit the function's validator does not know: {schema}")
            return {"t": kind, **{k: schema[k] for k in LIMITS[kind] if schema.get(k) is not None}}
        if kind not in KNOWN:
            raise ValueError(f"a type the function's validator does not know: {kind}")
        return getattr(self, "_" + kind.replace("-", "_"))(schema, defs)

    def _definitions(self, s: dict, defs: dict) -> dict:
        return self.node(s["schema"], {**defs, **{d["ref"]: d for d in s["definitions"]}})

    def _definition_ref(self, s: dict, defs: dict) -> dict:
        return self.node(defs[s["schema_ref"]], defs)

    def _nullable(self, s: dict, defs: dict) -> dict:
        return {"t": "nullable", "of": self.node(s["schema"], defs)}

    def _default(self, s: dict, defs: dict) -> dict:
        value = s["default_factory"]() if "default_factory" in s else s.get("default", PydanticUndefined)
        if value is PydanticUndefined:
            return self.node(s["schema"], defs)
        return {"t": "default", "of": self.node(s["schema"], defs), "value": to_jsonable_python(value)}

    def _list(self, s: dict, defs: dict) -> dict:
        limits = {k: s[k] for k in ("min_length", "max_length") if s.get(k) is not None}
        return {"t": "list", "of": self.node(s["items_schema"], defs), **limits}

    def _dict(self, s: dict, defs: dict) -> dict:
        return {"t": "dict", "keys": self.node(s["keys_schema"], defs), "of": self.node(s["values_schema"], defs)}

    def _enum(self, s: dict, _defs: dict) -> dict:
        return {"t": "enum", "values": [m.value for m in s["members"]]}

    def _literal(self, s: dict, _defs: dict) -> dict:
        return {"t": "literal", "values": list(s["expected"])}

    def _checked(self, when: str, s: dict, defs: dict) -> dict:
        name = s["function"]["function"].__qualname__
        return {"t": when, "check": name, "of": self.node(s["schema"], defs)}

    def _function_after(self, s: dict, defs: dict) -> dict:
        return self._checked("after", s, defs)

    def _function_before(self, s: dict, defs: dict) -> dict:
        return self._checked("before", s, defs)

    def _function_plain(self, s: dict, _defs: dict) -> dict:
        if s["function"]["function"].__qualname__ != "UploadFile._validate":
            raise ValueError("a check the function's validator does not know")
        return {"t": "file"}

    def _model(self, s: dict, defs: dict) -> dict:
        name, config = s["cls"].__name__, s.get("config", {})
        if unknown := config.keys() - {"title", "extra_fields_behavior", "from_attributes", "str_strip_whitespace"}:
            raise ValueError(f"{name} is configured in a way the function's validator does not know: {unknown}")
        inner, checks = s["schema"], []
        while inner["type"] == "function-after":
            checks.append(inner["function"]["function"].__qualname__)
            inner = inner["schema"]
        if inner["type"] == "definitions":
            defs, inner = {**defs, **{d["ref"]: d for d in inner["definitions"]}}, inner["schema"]
        fields = {}
        for key, field in inner["fields"].items():
            node = self.node(field["schema"], defs)
            fields[key] = stripped(node) if config.get("str_strip_whitespace") else node
        found = {"fields": fields, "forbid": config.get("extra_fields_behavior") == "forbid",
                 "checks": checks[::-1]}
        if self.models.setdefault(name, found) != found:
            raise ValueError(f"two models are called {name}")
        return {"t": "model", "name": name}


def stripped(node: dict) -> dict:
    """The node with the model's own rule for its texts: white space at the ends does not count."""
    if node["t"] == "str":
        return {**node, "strip_whitespace": True}
    return {**node, "of": stripped(node["of"])} if "of" in node else node


def ts_type(node: dict) -> str:
    kind = node["t"]
    if kind in ("default", "after", "before"):
        return ts_type(node["of"])
    if kind == "nullable":
        return f"{ts_type(node['of'])} | null"
    if kind == "list":
        return f"Array<{ts_type(node['of'])}>"
    if kind == "dict":
        return f"Record<string, {ts_type(node['of'])}>"
    if kind in ("enum", "literal"):
        return " | ".join(f'"{v}"' if isinstance(v, str) else str(v) for v in node["values"])
    if kind == "model":
        return node["name"]
    return {"str": "string", "date": "string", "int": "number", "bool": "boolean",
            "file": "File"}[kind]


def ts_fields(fields: dict[str, dict]) -> str:
    if not fields:
        return "Nothing"
    return "{ " + " ".join(f'"{name}": {ts_type(node)};' for name, node in fields.items()) + " }"
