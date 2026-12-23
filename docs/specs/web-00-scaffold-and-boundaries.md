# web-00 · Scaffold the web app and its module boundaries

## Problem Statement

June has a backend plan and a finished design, but no web app. Without fixed rules on how the code is split, the first few features will reach into each other's internals. Changes then spread across files, and agents working in parallel collide.

## Solution

Create `apps/web` as an empty but runnable React app with the full toolchain, and make the deep-module rules part of the build. One `check` command runs type checks, lint, boundary rules and tests. A planted deep import fails it. The agent instruction files say where code goes before anyone writes any.

## User Stories

1. As a developer, I want one command that type-checks, lints, checks boundaries and runs tests, so that I know a change is safe before I push.
2. As a developer, I want the dev server to start with one command, so that I can see the app at once.
3. As a developer, I want an import of another package's internals to fail the build, so that packages stay deep.
4. As a developer, I want tests that reach into a package's own internals to fail, so that tests only cover the interface.
5. As a developer, I want dependency cycles to fail the build, so that the graph stays a tree.
6. As a developer, I want the layering rules (foundation, frame, features) checked by the same tool, so that a feature can't import the shell.
7. As an agent, I want `AGENTS.md` to tell me the package rules and commands, so that I put new code in the right place.
8. As an agent using Claude Code, I want `CLAUDE.md` to point to the same rules, so that there is one source of truth.
9. As a developer, I want a copy-me example package, so that I can see the shape once.
10. As a developer, I want formatting and lint to be automatic, so that reviews skip style.
11. As a developer, I want the React Compiler on from day one, so that I don't hand-write memoization.

## Implementation Decisions

- Workspace: Bun workspaces at the repo root; `apps/web` joins `apps/api`.
- App: Vite, React 19, TypeScript strict, React Compiler, Tailwind v4, Biome, Vitest with jsdom and Testing Library, Playwright for e2e.
- Packages root is `src/packages` inside `apps/web`, flat, one folder per package.
- Run the setup-ts-deep-modules skill as written: dependency-cruiser config, `lint:boundaries` script, the example package, and the pass, fail, pass proof.
- Fill the config's layering stub with three rules:
  - Foundation packages (`api`, `theme`, `ui`, `shortcuts`) import no other web package.
  - `shell` imports only foundation packages.
  - A feature package imports foundation packages, plus only these feature entry points: `threads` (from `chat` and `visualize`) and `schedules`' status entry point (from `field-report`).
- `check` = typecheck, Biome, boundaries, Vitest. CI runs `check` and Playwright.
- No path aliases. Relative imports only, as the skill requires.

## Testing Decisions

- The proof for this stage is the skill's own: `lint:boundaries` passes, fails on a planted deep import in the example's tests, then passes once it is removed. Record the three runs in the PR.
- Add one layering proof: a planted import from `shell` into a feature fails with the layering rule's name.
- One Playwright smoke test opens the app and finds the root element.

## Out of Scope

- Any real package beyond the example.
- Theming, components and API calls (stages web-01 to web-04).
- Tauri.

## Further Notes

Agent docs, all in this stage:
- Root `AGENTS.md`: add a Web app section, covering location, `bun run check`, and a link to `apps/web/src/packages/README.md`.
- New `apps/web/AGENTS.md`: import only through entry points; no barrels; tokens only, never hex or raw px; tests through entry points on the fake adapter; Modest Dark is the default; copy follows the design system's voice.
- New `apps/web/CLAUDE.md`: `See AGENTS.md.`
- New `apps/web/src/packages/README.md`: written by the skill.

Delete the example package in web-02, once `theme` exists.
