# june

## Scripts

```bash
bun install         # install dependencies
bun run dev:api     # run apps/api/main.ts
bun run dev:worker  # run apps/worker/main.ts
bun run typecheck   # type check (bun check)
bun test            # unit and integration tests
bun run evals       # run eval suites (fails on missing suite or failing test)
bun run depcruise   # enforce module boundary rules
```

CI runs `bun check`, `bun test`, `bun evals/run.ts` and `bun run depcruise`.

Agent instructions: `AGENTS.md`. Architecture: `docs/architecture.md`.
