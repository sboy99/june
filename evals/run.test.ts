import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EVAL_SUITES, SOFT_SUITES, runSuites } from "./run.ts";

const roots: string[] = [];

function makeRoot(suites: Record<string, string | null>): string {
  const root = mkdtempSync(join(tmpdir(), "evals-"));
  roots.push(root);
  for (const [name, testBody] of Object.entries(suites)) {
    mkdirSync(join(root, name));
    if (testBody !== null) writeFileSync(join(root, name, "x.test.ts"), testBody);
  }
  return root;
}

const PASSING = `import {test,expect} from "bun:test"; test("ok",()=>expect(1).toBe(1));`;
const FAILING = `import {test,expect} from "bun:test"; test("bad",()=>expect(1).toBe(2));`;

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop()!, { recursive: true, force: true });
});

test("exits zero when every suite has a passing test", async () => {
  const root = makeRoot({ a: PASSING, b: PASSING });
  expect(await runSuites(root, ["a", "b"])).toBe(0);
});

test("exits non-zero when a suite directory is missing", async () => {
  const root = makeRoot({ a: PASSING });
  expect(await runSuites(root, ["a", "b"])).not.toBe(0);
});

test("exits non-zero when a suite has no test file", async () => {
  const root = makeRoot({ a: PASSING, b: null });
  expect(await runSuites(root, ["a", "b"])).not.toBe(0);
});

test("exits non-zero when a test fails", async () => {
  const root = makeRoot({ a: PASSING, b: FAILING });
  expect(await runSuites(root, ["a", "b"])).not.toBe(0);
});

test("a failing soft suite is reported but does not fail the run", async () => {
  const root = makeRoot({ a: PASSING, platform: FAILING });
  expect(await runSuites(root, ["a", "platform"], ["platform"])).toBe(0);
});

test("a soft suite with no test file still fails the run", async () => {
  const root = makeRoot({ a: PASSING, platform: null });
  expect(await runSuites(root, ["a", "platform"], ["platform"])).not.toBe(0);
});

test("a failing non-soft suite still fails when a soft suite is present", async () => {
  const root = makeRoot({ a: FAILING, platform: FAILING });
  expect(await runSuites(root, ["a", "platform"], ["platform"])).not.toBe(0);
});

test("platform is the default soft suite", () => {
  expect(SOFT_SUITES).toEqual(["platform"]);
});

test("the default suites include the platform smoke tests", () => {
  expect(EVAL_SUITES).toContain("platform");
});
