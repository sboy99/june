Default to using Bun instead of Node.js.

- Use `bun <file>` instead of `node <file>` or `ts-node <file>`
- Use `bun test` instead of `jest` or `vitest`
- Use `bun check` instead of `tsc --noEmit`
- Use `bun build <file.html|file.ts|file.css>` instead of `webpack` or `esbuild`
- Use `bun install` instead of `npm install` or `yarn install` or `pnpm install`
- Use `bun run <script>` instead of `npm run <script>` or `yarn run <script>` or `pnpm run <script>`
- Use `bunx <package> <command>` instead of `npx <package> <command>`
- Bun automatically loads .env, so don't use dotenv.

## APIs

- `bun:sqlite` for SQLite. Don't use `better-sqlite3`.
- `Bun.redis` for Redis. Don't use `ioredis`.
- `Bun.sql` for Postgres. Don't use `pg` or `postgres.js`.
- Prefer `Bun.file` over `node:fs`'s readFile/writeFile
- Bun.$`ls` instead of execa.

## Testing

Use `bun test` to run tests.

Exception: `apps/web` uses Vitest (not `bun test`) and Biome (not `bun fmt`), and builds with Vite (not `bun build`). See [Web app](#web-app).

```ts#index.test.ts
import { test, expect } from "bun:test";

test("hello world", () => {
  expect(1).toBe(1);
});
```

## Type checking

Use `bun check` to type check the project. It reads `tsconfig.json` and reports the same errors as `tsc`.

- `bun check src/index.ts` checks one file and what it imports
- `bun --check src/index.ts`, `bun test --check` and `bun build --check` type check first, and do nothing else if there is an error

## Architecture

Folder structure and design live in `docs/architecture.md`. Detailed diagram explanations are in `docs/diagram.md`; read it only when working on the agent flow, memory, guardrails or scheduler. Update it whenever the folder structure or architecture changes.

## Wire shapes

Request, response and stream event shapes live in `packages/contracts` (Zod). Change a schema there first, then both apps. Import one entry point per domain area (`@june/contracts/stream`); there is no barrel. `bun test` is rooted at `src/`, so run the workspace packages' tests with `bun test ./packages` (`bun run test` runs both).

## Traces

`GET /traces` is a read model over the stored spans: nothing writes through it, and every step is one span. A new span name goes in the kind table in `docs/architecture.md`; a span never carries message text, tool args or output (ADR-0017).

## Design tokens

`packages/tokens/theme.css` and `tokens.ts` are generated: edit `docs/design-system/tokens.json` and run `bun run --cwd packages/tokens build`, never the CSS.

## Web app

Lives in `apps/web`, a Bun workspace: React 19 with the React Compiler, Vite, Tailwind v4. Root `bun test`, `bun check`, `bun fmt` and `depcruise` skip it. It needs Node (version in its `package.json`) for Vite, Vitest and Playwright.

Run in `apps/web`:

- `bun run dev` starts the dev server (from the root: `bun run dev:web`)
- `bun run check` runs `bun check`, Biome, the boundary rules and Vitest
- `bun run lint:boundaries` runs the boundary rules alone
- `bun run test:e2e` runs the Playwright smoke test (once, first: `bunx playwright install chromium`)
- `bun run format` applies Biome fixes

Specs: `docs/specs/web-overview.md` (stages, build plan, spec issues). Design system: `docs/design-system/README.md` (voice, tokens, components, prototype). Read them before any web work.

Packages are deep modules: see [apps/web/src/packages/README.md](./apps/web/src/packages/README.md) before adding or importing one. Web-only rules are in [apps/web/AGENTS.md](./apps/web/AGENTS.md).

## Review

Reject any `new` of a collaborator (store, tracer, queue, bus, client) outside `apps/*/main.ts` and factories. Take collaborators as constructor or factory parameters.

## Coding standards

- Mark every class member with an explicit access modifier. A method or accessor that is part of a class's interface is written `public`, never left implicit; everything else is `private` (or `protected`). Constructors are the exception and take no modifier.

## Pull requests

One PR per issue. Never bundle a whole stage or milestone into a single PR.

- Closely related issues may share a PR, but cap it at 2 or 3 issues. A PR that closes more than that must be split.
- When issues depend on each other, create one PR per issue and stack them: each PR's base is the previous PR's branch, not `main`. Retarget to `main` as the parent merges.
- Each PR body closes only its own issues (`Closes #n`). Do not list issues it merely builds on.

## Agent skills

### Issue tracker

Issues live in GitHub Issues (`sboy99/june`), via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Default vocabulary: needs-triage, needs-info, ready-for-agent, ready-for-human, wontfix. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` + `docs/adr/` at the repo root. See `docs/agents/domain.md`.
