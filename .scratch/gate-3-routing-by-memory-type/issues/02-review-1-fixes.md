# 02: Review 1 fixes

Status: ready-for-agent
Blocked by: none

Fix, per `## Review 1` in `.scratch/gate-3-routing-by-memory-type/spec.md`:

1. Blocker: `MemoryWriteGate.sanitize` must not leave part of a multi-token secret. Add a Gate 3 local pass so that after a sensitive key (`password`, `token`, `api_key`, `secret`, `authorization`, `cookie`) and `:` or `=`, everything to the end of the line is redacted (this covers `Basic <b64>`). Do not change `observability/redaction.py`. Anything still secret-shaped after the pass is denied.
2. Tests: multi-token cases (`Authorization: Basic dXNlcjpwYXNz`, `password: correct horse battery staple`, `token = abc def`, `cookie: a=1; b=2`) at gate level and one through the router to a Fact. Ordinary text with no key stays unchanged.
3. ADR 0029: correct the ADR 0011 claim (not superseded; 0011 is fail-closed only; cite `SecretClassifier` and the ARCHITECTURE gate table). Note that `trace_id` comes from request context.

Done when: `make check` and `make arch` pass; red-team suite passes; commit `fix: redact whole secret values in Gate 3 sanitize (SHIP-517)`.
