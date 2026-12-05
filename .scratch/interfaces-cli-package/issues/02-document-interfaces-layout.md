# 02: The `interfaces/<name>/` layout is documented

**What to build:** Record the layout so the next interface knows where to go. Update the `interfaces` bullet and module map in `docs/ARCHITECTURE.md` to say the CLI lives in `interfaces/cli/` and that each interface is its own `interfaces/<name>/` package with its own entry point. Add `docs/adr/0022-interfaces-one-package-per-interface.md` from `0000-template.md`: context (flat `cli_*.py` files), decision (one package per interface, lowercase, no `cli_` prefix, shared code stays in the interface until a second one needs it), consequences (no shims, no `http/` placeholder, tests stay flat). Touch `docs/GLOSSARY.md` only if a term points at a file path. Do not edit ADR 0019.

**Blocked by:** 01: CLI lives in `interfaces/cli/` and everything still works.

**Status:** ready-for-agent

- [ ] `docs/ARCHITECTURE.md` names `interfaces/cli/` and states the `interfaces/<name>/` convention
- [ ] ADR 0022 exists, follows the template, and does not contradict ADR 0019
- [ ] No doc references the old flat paths (`interfaces/cli_*.py`)
- [ ] `make check` passes

Note: ADR numbers 0020 and 0021 were already taken, so this ADR is 0022.
