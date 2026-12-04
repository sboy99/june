# 01: Model saves a profile Fact with `remember` and it is recalled in a later Session

**What to build:** A user says "save my name as Shadow for future sessions" and the model stores it in the same turn through a new `remember(text, profile_key?)` Tool. In a fresh Session for the same user, the profile Fact is in the prompt, so the agent knows the name. A later value for the same Profile key replaces the earlier one. The Tool's description tells the model when to call it, what a Profile key does and that secrets are never stored; `persona/SOUL.md` is not changed. The Tool depends on a port in `tooling` (tooling and memory are independent layers), and the composition root fills it from `RememberFact` with source `agent` and the configured user id. Risk `low`. Not on the Sub-agent allowlist.

**Blocked by:** None (can start immediately).

**Status:** ready-for-agent

- [ ] Test first at the `build_app` + `chat_service` seam with a scripted `MockChatModel`: a `remember` call with Profile key `name` makes the Fact appear in the system message of a fresh Session for the same user
- [ ] A second `remember` with the same Profile key supersedes the first; only the new value is recalled
- [ ] The registry exposes `remember` at Risk `low`; its description covers when to call it, `profile_key` and secrets (about 60 words or fewer)
- [ ] `tooling` does not import `memory`; `make arch` passes
- [ ] `persona/SOUL.md` is unchanged by this ticket
- [ ] `docs/ARCHITECTURE.md` `tooling` entry mentions `remember`; `docs/GLOSSARY.md` already has the term (kept in step)
