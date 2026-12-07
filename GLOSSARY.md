# june

A personal AI agent that answers requests, uses tools, remembers across sessions and works unattended. This glossary fixes the words used across its stages and modules.

## Language

**Envelope**:
The identity and tracing context attached to every request: who it is for (`user_id`), which conversation it belongs to (`session_id`), its trace, and its Principal.
_Avoid_: Context (clashes with the model's context), request metadata

**Principal**:
Who or what initiated a request: a user, the scheduler, or a sub-agent. It decides which policy applies.
_Avoid_: Actor, caller, role

**Gate**:
One of four guard points placed where untrusted data crosses into something that acts or persists: input (1), tool call (2), memory write (3), reply (4).
_Avoid_: Filter, middleware, check (a Check is one rule inside a Gate)

**Policy**:
The budgets, tool grants and ask/deny rules a run operates under, chosen by its Principal.
_Avoid_: Permissions, profile

**Stage**:
A shippable increment of the build plan (S0 to S6), done only when its exit criteria pass as evals.
_Avoid_: Phase, milestone, sprint

**Eval**:
An automated suite that measures agent behaviour against a threshold, run in CI. Distinct from a unit test, which checks code.
_Avoid_: Benchmark, test suite
