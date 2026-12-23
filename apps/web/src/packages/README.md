# Web packages

Each package is a deep module: a lot of behaviour behind a small interface. The files at its root are its entry points and the only public surface. Everything in a subfolder is private.

```
src/packages/<name>/
  index.ts          entry point (public); add more root files as needed
  lib/impl.ts       implementation (private)
  tests/x.test.ts   tests and fixtures (private)
```

Copy [`example/`](./example/) to start a package.

```ts
// <name>/index.ts
import { composeGreeting } from "./lib/impl.ts";

export function greet(name: string): string {
  return composeGreeting(name);
}

// <name>/tests/x.test.ts
import { greet } from "../index.ts";
```

Do not write barrel files. Expose several small entry points (`index.ts`, `status.ts`, `peek.ts`) instead of re-exporting a whole subtree through one index.

## Boundary rules

Check them with `bun run lint:boundaries` in `apps/web` (`bun run check` includes it). The config is [`.dependency-cruiser.cjs`](../../.dependency-cruiser.cjs).

**Entry points only.** Code outside a package, whether app code or another package, imports only the package's root files, never anything in its subfolders.

**Free inside.** A package's own files import each other freely.

**Tests use entry points.** Files in `tests/` import entry points (any package's, including their own) and their own `tests/` fixtures, never a `lib/`. Only tests may import a `tests/` folder.

**No cycles.** No dependency cycles anywhere in `src/`.

## Layering

These say which packages may depend on which, and they apply to tests too.

| Package                                       | May import, besides itself |
| --------------------------------------------- | -------------------------- |
| Foundation: `api`, `theme`, `ui`, `shortcuts` | no other package           |
| Frame: `shell`                                | foundation                 |
| Feature: every other package                  | foundation                 |
| `chat`, `visualize`                           | also `threads`             |
| `field-report`                                | also `schedules/status.ts` |
