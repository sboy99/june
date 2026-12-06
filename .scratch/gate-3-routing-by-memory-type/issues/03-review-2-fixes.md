# 03: Review 2 fixes

Status: ready-for-agent
Blocked by: none

Fix, per `## Review 2` in `.scratch/gate-3-routing-by-memory-type/spec.md`:

1. `_SECRET_LINE` in `src/june/safety/application/memory_write_gate.py`: match sensitive words inside compound names (`client_secret`, `access_token`, `aws_secret_access_key`, `private_key`, `passwd`, `pwd`, `api-key`), not only as whole words. Do not break ordinary words (`tokens: 5`, `tokenizer: bert`, `author: Bob`, `secret santa: Alice` stay unchanged).
2. Empty value followed by a newline (`password:\nabc`, `Authorization:\nBasic abc`): redact through the next non-empty line. Multi-line quoted values (`secret = "line1\nline2"`): redact to the closing quote.
3. Reuse the sensitive-key list from `observability/redaction.py` (export a shared constant or pattern; do not change what `redact_text` matches) instead of repeating it.
4. Tests for each probe above, plus the ordinary-text cases staying unchanged.
5. ADR 0029 and the spec: say Gate 3 redacts values that follow a sensitive key and does not detect free-standing token shapes (`ghp_...`, `AKIA...`, URL credentials); note that as a follow-up. Remove any claim that the classifier denies all leftovers.

Done when: `make check`, `make arch` and `tests/e2e/test_red_team.py` pass; commit `fix: cover compound and multi-line secrets in Gate 3 sanitize (SHIP-517)`.
