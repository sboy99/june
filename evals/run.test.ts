import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { EVAL_SUITES, liveEnabled, runSuites, SOFT_SUITES } from "./run.ts";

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

test("the default suites include the plumbing hard Evals", () => {
  expect(EVAL_SUITES).toContain("plumbing");
  expect(SOFT_SUITES).not.toContain("plumbing");
});

test("the default suites include the privacy hard Evals", () => {
  expect(EVAL_SUITES).toContain("privacy");
  expect(SOFT_SUITES).not.toContain("privacy");
});

const LIVE_MARKER = `import {test} from "bun:test"; test("live ran",()=>{ throw new Error("live suite must not run"); });`;

function makeLiveRoot(): string {
  const root = makeRoot({ a: PASSING });
  writeFileSync(join(root, "a", "x.live.test.ts"), LIVE_MARKER);
  return root;
}

function collect(): { lines: string[]; log: (line: string) => void } {
  const lines: string[] = [];
  return { lines, log: (line) => lines.push(line) };
}

test("live test files are skipped with a clear message when live evals are off", async () => {
  const root = makeLiveRoot();
  const { lines, log } = collect();
  expect(await runSuites(root, ["a"], [], { live: false, log })).toBe(0);
  expect(lines.join("\n")).toContain("JUNE_EVAL_LIVE=1");
  expect(lines.join("\n")).toContain("x.live.test.ts");
});

test("live test files run when live evals are on", async () => {
  const root = makeLiveRoot();
  const { log } = collect();
  expect(await runSuites(root, ["a"], [], { live: true, log })).not.toBe(0);
});

test("a suite with only live test files counts as having no test file", async () => {
  const root = makeRoot({ a: null });
  writeFileSync(join(root, "a", "x.live.test.ts"), PASSING);
  const { log } = collect();
  expect(await runSuites(root, ["a"], [], { live: false, log })).not.toBe(0);
});

test("liveEnabled reads JUNE_EVAL_LIVE", () => {
  expect(liveEnabled({ JUNE_EVAL_LIVE: "1" })).toBe(true);
  expect(liveEnabled({ JUNE_EVAL_LIVE: "0" })).toBe(false);
  expect(liveEnabled({})).toBe(false);
});

test("the background suite is part of the blocking suites", () => {
  expect(EVAL_SUITES).toContain("background");
  expect(SOFT_SUITES).not.toContain("background");
});

test("the learning suite is part of the blocking suites", () => {
  expect(EVAL_SUITES).toContain("learning");
  expect(SOFT_SUITES).not.toContain("learning");
});
