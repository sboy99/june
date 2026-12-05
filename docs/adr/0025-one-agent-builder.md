# ADR 0025: One agent builder, no DI container

- Status: accepted
- Supersedes: [ADR 0006](0006-one-composition-root.md)

## Context
ADR 0006 named the wiring layer a "composition root" with `build_app` returning an `App`. The name described the pattern, not what it builds, and `App` hid that the product is an agent. The decision itself still holds: something must construct adapters and hand them to modules.

## Decision
`june/agent.py` exposes one function, `build_agent(settings)`, that returns an `Agent`, with explicit arguments. No container, no globals, no service locator. Helpers are sibling modules (`agent_tooling.py`, `agent_scheduling.py`) that `agent.py` imports; they count as the agent builder and carry the same import-linter exceptions. The rename is behavior-neutral.

## Consequences
All wiring is visible in one entry point. It can grow long, in which case we split helpers but keep a single entry point. Live docs say "agent builder" where they said "composition root". ADR 0006 stays as history.

## Alternatives considered
Keeping the old names (the name keeps misleading); a package split (`june/agent/`, rejected as unneeded churn); a DI container (hidden wiring, magic).
