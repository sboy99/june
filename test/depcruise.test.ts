import { expect, test } from "bun:test";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const fixtures = join(import.meta.dir, "fixtures", "depcruise");
const config = join(root, ".dependency-cruiser.cjs");
const depcruise = join(root, "node_modules", ".bin", "depcruise");

interface Violation {
  readonly rule: { readonly name: string };
  readonly from: string;
}

/** Runs the repo's depcruise config against a fixture tree and returns the violations found. */
async function cruise(fixture: string, targets: readonly string[]): Promise<readonly Violation[]> {
  const proc = Bun.spawn(
    [
      depcruise,
      ...targets,
      "--config",
      config,
      "--ts-config",
      join(root, "tsconfig.json"),
      "--output-type",
      "json",
    ],
    { cwd: join(fixtures, fixture), stdout: "pipe", stderr: "pipe" },
  );
  const out = await new Response(proc.stdout).text();
  await proc.exited;
  return (JSON.parse(out) as { summary: { violations: Violation[] } }).summary.violations;
}

/** Each test spawns depcruise; CI runners are slower than the 5s default allows. */
const CRUISE_TIMEOUT_MS = 30_000;

const names = (violations: readonly Violation[]): string[] => violations.map((v) => v.rule.name);

test(
  "core-imports-nothing catches src/core importing another module",
  async () => {
    const violations = await cruise("core-imports-nothing", ["src"]);

    expect(names(violations)).toEqual(["core-imports-nothing"]);
  },
  CRUISE_TIMEOUT_MS,
);

test(
  "modules-import-only-core catches one module importing another",
  async () => {
    const violations = await cruise("modules-import-only-core", ["src"]);

    expect(names(violations)).toEqual(["modules-import-only-core"]);
  },
  CRUISE_TIMEOUT_MS,
);

test(
  "only-store-imports-sqlite catches bun:sqlite and Drizzle imports outside src/store, including evals",
  async () => {
    const violations = await cruise("only-store-imports-sqlite", ["src", "evals"]);

    expect(violations.map((v) => `${v.rule.name}:${v.from}`).sort()).toEqual([
      "only-store-imports-sqlite:evals/bad.ts",
      "only-store-imports-sqlite:src/obs/bad.ts",
    ]);
  },
  CRUISE_TIMEOUT_MS,
);

test(
  "src/store may import bun:sqlite without a violation",
  async () => {
    const violations = await cruise("clean", ["src"]);

    expect(violations).toEqual([]);
  },
  CRUISE_TIMEOUT_MS,
);

test(
  "only-worker-wires-skills catches the api importing src/skills and lets the worker",
  async () => {
    const violations = await cruise("only-worker-wires-skills", ["src", "apps"]);

    expect(violations.map((v) => `${v.rule.name}:${v.from}`)).toEqual([
      "only-worker-wires-skills:apps/api/bad.ts",
    ]);
  },
  CRUISE_TIMEOUT_MS,
);
