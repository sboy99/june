# Web packages

Each package is a deep module: a lot of behaviour behind a small interface. The files at its root are its entry points and the only public surface. Everything in a subfolder is private.

```
src/packages/<name>/
  index.ts          entry point (public); add more root files as needed
  lib/impl.ts       implementation (private)
  tests/x.test.ts   tests and fixtures (private)
```

[`theme/`](./theme/) shows the shape with more than one entry point.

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

**Entry points only.** Code outside a package folder, whether app code, `e2e/`, a file directly in `src/packages/` or another package, imports only the package's root files, never anything in its subfolders.

**Packages import only packages.** A file in a package imports no local code outside `src/packages/<name>/`: not `src/app/`, not a file directly in `src/packages/`. Such a module could re-export any package and bypass the layering below. npm dependencies are fine.

**Free inside.** A package's own files import each other freely.

**Tests use entry points.** A test is any file in `tests/`, or a `*.test.ts(x)` file anywhere in a package. Tests import entry points (any package's, including their own) and their own `tests/` fixtures, never a `lib/`. Only tests may import a `tests/` folder.

**No cycles.** No dependency cycles anywhere in `src/` or `e2e/`.

## Layering

These say which packages may depend on which, and they apply to tests too.

| Package                                                  | May import, besides itself |
| -------------------------------------------------------- | -------------------------- |
| Foundation: `api`, `theme`, `ui`, `shortcuts`, `storage` | no other package           |
| Frame: `shell`                                           | foundation                 |
| Feature: every other package                             | foundation                 |
| `chat`, `visualize`                                      | also `threads`             |
| `field-report`                                           | also `schedules/status.ts` |
