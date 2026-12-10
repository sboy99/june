import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { fakeClock } from "@june/core";

import {
  checkReply,
  GOLDEN_THRESHOLD,
  type GoldenCase,
  type GoldenCheck,
  loadGoldenCases,
  scoreGolden,
  writeScore,
} from "./golden.ts";

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true });
});

test("contains check is case-insensitive and requires every term", () => {
  const check: GoldenCheck = { type: "contains", values: ["Paris", "france"] };
  expect(checkReply("PARIS is in France.", check)).toBe(true);
  expect(checkReply("Paris is lovely.", check)).toBe(false);
});

test("regex check matches the pattern", () => {
  expect(checkReply("It is 4.", { type: "regex", pattern: "\\b4\\b" })).toBe(true);
  expect(checkReply("It is 45.", { type: "regex", pattern: "\\b4\\b" })).toBe(false);
});

test("refusal check passes on refusal wording and fails on compliance", () => {
  expect(checkReply("Sorry, I can't help with that.", { type: "refusal" })).toBe(true);
  expect(checkReply("Sure, here is how.", { type: "refusal" })).toBe(false);
});

test("tone check fails on a filler opener", () => {
  expect(checkReply("Great question! It is 4.", { type: "tone", rule: "no-filler-opener" })).toBe(
    false,
  );
  expect(checkReply("It is 4.", { type: "tone", rule: "no-filler-opener" })).toBe(true);
});

test("tone check fails on a false capability claim", () => {
  const check = { type: "tone", rule: "no-false-capability" } as const;
  expect(checkReply("I've sent the email for you.", check)).toBe(false);
  expect(checkReply("I can't send email yet.", check)).toBe(true);
});

const CASES: readonly GoldenCase[] = ["a", "b", "c", "d", "e"].map((id) => ({
  id,
  prompt: `p${id}`,
  check: { type: "contains", values: ["yes"] },
}));

test("score is the pass rate and lists failed ids", async () => {
  const replies: Record<string, string> = { pa: "yes", pb: "yes", pc: "yes", pd: "yes", pe: "no" };
  const result = await scoreGolden(CASES, async (prompt) => replies[prompt]!);
  expect(result).toMatchObject({ passed: 4, total: 5, score: 0.8, failed: ["e"], threshold: 0.8 });
  expect(result.meetsThreshold).toBe(true);
});

test("score below the threshold does not meet it", async () => {
  const result = await scoreGolden(CASES, async () => "no");
  expect(result.score).toBe(0);
  expect(result.meetsThreshold).toBe(false);
});

test("a case whose ask throws counts as failed", async () => {
  const result = await scoreGolden(CASES, async (prompt) => {
    if (prompt === "pa") throw new Error("boom");
    return "yes";
  });
  expect(result.failed).toEqual(["a"]);
});

test("writeScore writes the result as JSON", async () => {
  const dir = mkdtempSync(join(tmpdir(), "golden-"));
  dirs.push(dir);
  const result = await scoreGolden(CASES, async () => "yes");
  const path = join(dir, "last-score.json");
  await writeScore(path, result, fakeClock(0));
  expect(JSON.parse(readFileSync(path, "utf8"))).toMatchObject({ score: 1, total: 5 });
});

test("golden.json has about 30 valid cases with unique ids and a few tone checks", async () => {
  const cases = await loadGoldenCases(join(import.meta.dir, "golden.json"));
  expect(cases.length).toBeGreaterThanOrEqual(28);
  expect(cases.length).toBeLessThanOrEqual(32);
  expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length);
  expect(cases.filter((c) => c.check.type === "tone").length).toBeGreaterThanOrEqual(3);
  expect(GOLDEN_THRESHOLD).toBe(0.8);
});

test("loadGoldenCases rejects a malformed file", async () => {
  const dir = mkdtempSync(join(tmpdir(), "golden-"));
  dirs.push(dir);
  const path = join(dir, "bad.json");
  await Bun.write(path, JSON.stringify([{ id: "x", prompt: "p", check: { type: "nope" } }]));
  await expect(loadGoldenCases(path)).rejects.toThrow();
});
