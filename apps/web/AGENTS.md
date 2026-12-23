# June web app

Repo-wide rules are in [`../../AGENTS.md`](../../AGENTS.md); its "Web app" section lists the commands. `bun run check` here is the gate.

- Code goes in deep modules under `src/packages/`; `src/main.tsx` and `src/app/` only wire them together. Read [`src/packages/README.md`](src/packages/README.md) before adding or importing one.
- Import a package only through its entry points (its root files). Relative imports, no path aliases.
- A package imports no local code outside `src/packages/<name>/`, so nothing from `src/app/`.
- No barrels: never re-export a package's subtree through one index.
- Only the `api` package touches the network (`fetch`, SSE). Everything else asks its `JuneClient`, from `useJuneClient`.
- A new endpoint gets its fake implementation in `api` in the same change.
- `VITE_JUNE_API` picks the adapter: unset or `fake`, else the API's base URL (`http://127.0.0.1:3000`), with `VITE_JUNE_TOKEN` once the server has a token. Set them in `apps/web/.env.local`. The server allows one origin, `JUNE_WEB_ORIGIN`.
- `src/packages/api/tests/contract.ts` runs against the fake and against a real API on the offline model, which the test starts with `bun`. A change to threads or messages keeps both passing.
- Style with design tokens only, never a hex value or a raw px value.
- Test through entry points, on the fake `api` adapter. No test reaches into `lib/`.
- Modest Dark (`modest-dark`) is the default theme and the fallback.
- UI copy follows the voice in [`../../docs/design-system/README.md`](../../docs/design-system/README.md#voice).
