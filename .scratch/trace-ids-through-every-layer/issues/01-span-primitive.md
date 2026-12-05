# 01: Span primitive in observability

Status: ready-for-agent
Blocked by: none

Implement `observability.span` as in the spec (fields, nesting via context variable, error status, restore on exit, redaction) and add Span / Span id to docs/GLOSSARY.md. Export from `june.observability`.

Done when: tests cover it and `make check` passes.
