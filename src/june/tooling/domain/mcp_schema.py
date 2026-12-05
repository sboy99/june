"""Which MCP argument schemas the registry validator can fully check."""

from collections.abc import Mapping
from typing import Any

_SCHEMA_KEYS = frozenset(
    {"type", "properties", "required", "additionalProperties", "description", "title", "$schema"}
)
_RULE_KEYS = frozenset({"type", "enum", "description", "title", "default", "items"})
_TYPE_NAMES = frozenset({"string", "integer", "number", "boolean", "array", "object", "null"})


def _valid_type(value: object) -> bool:
    if isinstance(value, str):
        return value in _TYPE_NAMES
    return isinstance(value, list) and bool(value) and all(_valid_type(v) for v in value)


def _rule_supported(rule: object) -> bool:
    if not isinstance(rule, Mapping) or not set(rule) <= _RULE_KEYS:
        return False
    if "type" in rule and not _valid_type(rule["type"]):
        return False
    return not ("enum" in rule and not isinstance(rule["enum"], list))


def schema_is_supported(schema: Mapping[str, Any]) -> bool:
    """True when every feature of `schema` is one the registry validator actually checks."""
    if not set(schema) <= _SCHEMA_KEYS or schema.get("type", "object") != "object":
        return False
    properties = schema.get("properties", {})
    if not isinstance(properties, Mapping) or not all(map(_rule_supported, properties.values())):
        return False
    required = schema.get("required", [])
    if not isinstance(required, list) or not all(isinstance(key, str) for key in required):
        return False
    return isinstance(schema.get("additionalProperties", True), bool)
