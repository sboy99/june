import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const pkg = await Bun.file(join(root, "package.json")).json();

test("layer and app folders exist", () => {
  for (const dir of [
    "apps/api",
    "apps/worker",
    "apps/cli",
    "src/core",
    "src/store",
    "src/obs",
    "src/config",
    "src/jobs",
    "src/events",
    "evals",
  ]) {
    expect(existsSync(join(root, dir)), dir).toBe(true);
  }
});

test("apps/cli is empty apart from a placeholder", async () => {
  const entries = await Array.fromAsync(
    new Bun.Glob("*").scan({ cwd: join(root, "apps/cli"), dot: true }),
  );
  expect(entries.filter((e) => e !== ".gitkeep")).toEqual([]);
});

test("@june/* resolves to src/* at runtime", async () => {
  const mod = await import("@june/core/index");
  expect(mod).toBeDefined();
});

test("old entry point and shoot script are gone, dev scripts exist", () => {
  expect(existsSync(join(root, "src/main.ts"))).toBe(false);
  expect(pkg.scripts.shoot).toBeUndefined();
  expect(pkg.scripts["dev:api"]).toBe("bun run apps/api/main.ts");
  expect(pkg.scripts["dev:worker"]).toBe("bun run apps/worker/main.ts");
});
