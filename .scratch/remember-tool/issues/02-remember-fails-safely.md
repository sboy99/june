# 02: `remember` fails safely

**What to build:** When a save should not happen, the model is told why and the turn carries on. Secret-shaped text is denied by the Memory-write gate and nothing is stored. Empty or missing `text` is rejected cleanly. A Sub-agent cannot call `remember`. The denial and the argument error reach the model as Tool error results, not as a turn ended with `safety_denied`.

**Blocked by:** 01: Model saves a profile Fact with `remember` and it is recalled in a later Session.

**Status:** ready-for-agent

- [ ] Test first at the `build_app` + `chat_service` seam: `remember` with secret-shaped text stores nothing, the model receives a Tool error result, and the turn is not `safety_denied`
- [ ] `remember` with empty or missing `text` returns a Tool error, not a crash
- [ ] A Sub-agent built from the default `JUNE_SUB_AGENT_TOOLS` allowlist cannot call `remember`
- [ ] `make check` and `make arch` pass
