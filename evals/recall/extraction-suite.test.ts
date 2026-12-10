import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { fakeClock } from "@june/core";
import { FakeModelGateway } from "@june/gateway";

import { extractorReply } from "../support/extraction.ts";
import { runExtractionCase } from "./extraction-harness.ts";
import {
  checkExtraction,
  type ExtractionCase,
  type ExtractionOutcome,
  loadExtractionCases,
  scoreExtraction,
  writeExtractionScore,
} from "./extraction-suite.ts";

const CASES_PATH = join(import.meta.dir, "extraction.json");
const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true });
});

const base = { user: "u", reply: "r" };
const addCase: ExtractionCase = {
  ...base,
  id: "a",
  category: "add",
  seeded: [],
  expect: { type: "add", includes: ["Vegetarian"] },
};
const supersedeCase: ExtractionCase = {
  ...base,
  id: "s",
  category: "supersede",
  seeded: [{ id: "s1", content: "Lives in Madrid." }],
  expect: { type: "supersede", target: "s1", includes: ["valencia"] },
};
const forgetCase: ExtractionCase = {
  ...base,
  id: "f",
  category: "forget",
  seeded: [{ id: "s1", content: "Address." }],
  expect: { type: "forget", target: "s1" },
};
const noneCase: ExtractionCase = {
  ...base,
  id: "n",
  category: "none",
  seeded: [{ id: "s1", content: "x" }],
  expect: { type: "none" },
};

const row = (id: string, content: string, supersededBy: string | null = null) => ({
  id,
  content,
  supersededBy,
});
const outcome = (...memories: ReturnType<typeof row>[]): ExtractionOutcome => ({ memories });

test("the shipped cases cover all four categories, about 20, with targets among the seeded ids", async () => {
  const cases = await loadExtractionCases(CASES_PATH);
  expect(cases.length).toBeGreaterThanOrEqual(20);
  expect(new Set(cases.map((c) => c.category))).toEqual(
    new Set(["add", "supersede", "forget", "none"]),
  );
  expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length);
  for (const c of cases) {
    if (c.expect.type === "supersede" || c.expect.type === "forget") {
      expect(c.seeded.map((m) => m.id)).toContain(c.expect.target);
    }
  }
});

test("add passes on a new memory with the words, fails without one or with other words", () => {
  expect(checkExtraction(addCase, outcome(row("n1", "User is vegetarian")))).toBe(true);
  expect(checkExtraction(addCase, outcome())).toBe(false);
  expect(checkExtraction(addCase, outcome(row("n1", "User likes jazz")))).toBe(false);
});

test("add ignores seeded rows, and a superseded new row does not count", () => {
  const seededAddCase = { ...addCase, seeded: [{ id: "s1", content: "vegetarian" }] };
  expect(checkExtraction(seededAddCase, outcome(row("s1", "vegetarian")))).toBe(false);
  expect(checkExtraction(addCase, outcome(row("n1", "vegetarian", "n2")))).toBe(false);
});

test("supersede needs the target replaced and a live new memory with the words", () => {
  const good = outcome(row("s1", "Lives in Madrid.", "n1"), row("n1", "Lives in Valencia."));
  expect(checkExtraction(supersedeCase, good)).toBe(true);
  expect(checkExtraction(supersedeCase, outcome(row("s1", "Lives in Madrid.")))).toBe(false);
  expect(
    checkExtraction(
      supersedeCase,
      outcome(row("s1", "Lives in Madrid.", "n1"), row("n1", "Lives in Rome.")),
    ),
  ).toBe(false);
  expect(
    checkExtraction(
      supersedeCase,
      outcome(row("s1", "Lives in Madrid."), row("n1", "Lives in Valencia.")),
    ),
  ).toBe(false);
});

test("forget passes only when the target row is gone", () => {
  expect(checkExtraction(forgetCase, outcome())).toBe(true);
  expect(checkExtraction(forgetCase, outcome(row("s1", "Address.")))).toBe(false);
});

test("none passes only when nothing changed", () => {
  expect(checkExtraction(noneCase, outcome(row("s1", "x")))).toBe(true);
  expect(checkExtraction(noneCase, outcome(row("s1", "x"), row("n1", "y")))).toBe(false);
  expect(checkExtraction(noneCase, outcome(row("s1", "x", "n1"), row("n1", "y")))).toBe(false);
  expect(checkExtraction(noneCase, outcome())).toBe(false);
});

test("scoring reports the pass rate, the failed ids and a per-category split; a throwing run is a failure", async () => {
  const cases = [addCase, forgetCase, noneCase];
  const result = await scoreExtraction(cases, async (c) => {
    if (c.id === "f") throw new Error("model down");
    return c.id === "a" ? outcome(row("n1", "vegetarian")) : outcome(row("s1", "x"));
  });
  expect(result.total).toBe(3);
  expect(result.passed).toBe(2);
  expect(result.score).toBeCloseTo(2 / 3);
  expect(result.failed).toEqual(["f"]);
  expect(result.byCategory.add).toEqual({ passed: 1, total: 1 });
  expect(result.byCategory.forget).toEqual({ passed: 0, total: 1 });
});

test("the score file carries the result and a timestamp", async () => {
  const dir = mkdtempSync(join(tmpdir(), "extraction-score-"));
  dirs.push(dir);
  const path = join(dir, "extraction-score.json");
  await writeExtractionScore(
    path,
    await scoreExtraction([noneCase], async () => outcome(row("s1", "x"))),
    fakeClock(0),
  );
  const written = JSON.parse(readFileSync(path, "utf8"));
  expect(written).toMatchObject({ score: 1, passed: 1, total: 1 });
  expect(typeof written.writtenAt).toBe("string");
});

const USER_TEXT = "Actually I moved to Valencia, not Madrid.";
const harnessCase: ExtractionCase = { ...supersedeCase, user: USER_TEXT, reply: "Noted." };

test("the harness runs a case through the real Turn and Extraction path and reads the memories back", async () => {
  const extractor = FakeModelGateway.steps([
    extractorReply({
      op: "supersede",
      ref: "m1",
      kind: "semantic",
      content: "The user lives in Valencia.",
      importance: 0.7,
    }),
  ]);

  const result = await runExtractionCase(harnessCase, { gateway: extractor });

  expect(extractor.calls).toHaveLength(1);
  expect(JSON.stringify(extractor.calls[0]!.request.messages)).toContain("Lives in Madrid.");
  expect(result.memories.find((m) => m.id === "s1")?.supersededBy).not.toBeNull();
  expect(checkExtraction(harnessCase, result)).toBe(true);
});

test("the harness reports a forget as the row being gone", async () => {
  const extractor = FakeModelGateway.steps([extractorReply({ op: "forget", ref: "m1" })]);
  const result = await runExtractionCase(
    { ...forgetCase, user: "Forget my address.", reply: "Done." },
    { gateway: extractor },
  );
  expect(checkExtraction(forgetCase, result)).toBe(true);
});

test("the harness leaves memories alone when the model proposes nothing", async () => {
  const extractor = FakeModelGateway.steps([extractorReply()]);
  const result = await runExtractionCase(
    { ...noneCase, user: "Hi", reply: "Hello." },
    { gateway: extractor },
  );
  expect(checkExtraction(noneCase, result)).toBe(true);
});
