import { FakeClock } from "@june/core";
import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FakeEmbedder } from "@june/gateway";
import { EVAL_EMBEDDING_VERSION } from "../support/eval-app.ts";
import { createSeededRecall } from "./recall-harness.ts";
import {
  RECALL_K,
  RECALL_THRESHOLD,
  loadRecallSuite,
  scoreRecall,
  writeRecallScore,
  type RecallSuite,
} from "./recall-suite.ts";

const SUITE_PATH = join(import.meta.dir, "recall.json");
const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true });
});

const tiny: RecallSuite = {
  memories: [
    { id: "a", kind: "semantic", content: "The user likes red apples." },
    { id: "b", kind: "semantic", content: "The user lives in Oslo." },
  ],
  queries: [
    { id: "q1", query: "fruit", expected: ["a"] },
    { id: "q2", query: "city", expected: ["b"] },
  ],
};

test("the shipped suite has about 40 queries whose expected ids are all seeded", async () => {
  const suite = await loadRecallSuite(SUITE_PATH);
  const ids = new Set(suite.memories.map((m) => m.id));
  expect(suite.queries.length).toBeGreaterThanOrEqual(40);
  expect(ids.size).toBe(suite.memories.length);
  for (const q of suite.queries) for (const id of q.expected) expect(ids.has(id)).toBe(true);
});

test("a suite naming an unseeded expected id is rejected", async () => {
  const dir = mkdtempSync(join(tmpdir(), "recall-suite-"));
  dirs.push(dir);
  const path = join(dir, "bad.json");
  await Bun.write(path, JSON.stringify({ ...tiny, queries: [{ id: "q", query: "x", expected: ["nope"] }] }));
  await expect(loadRecallSuite(path)).rejects.toThrow();
});

test("recall@5 is 1 when every expected id is in the top 5", async () => {
  const result = await scoreRecall(tiny, async (query) => (query === "fruit" ? ["a"] : ["b"]));
  expect(result.score).toBe(1);
  expect(result.failed).toEqual([]);
  expect(result.meetsThreshold).toBe(true);
});

test("an expected id ranked below the top 5 does not count", async () => {
  const seen: string[] = [];
  const result = await scoreRecall(tiny, async (query) => {
    seen.push(query);
    return ["x1", "x2", "x3", "x4", "x5", query === "fruit" ? "a" : "b"];
  });
  expect(RECALL_K).toBe(5);
  expect(result.score).toBe(0);
  expect(result.failed).toEqual(["q1", "q2"]);
  expect(result.meetsThreshold).toBe(false);
});

test("a query with several expected ids scores the fraction found", async () => {
  const suite: RecallSuite = { ...tiny, queries: [{ id: "q", query: "both", expected: ["a", "b"] }] };
  const result = await scoreRecall(suite, async () => ["a", "zzz"]);
  expect(result.score).toBe(0.5);
  expect(result.failed).toEqual(["q"]);
});

test("a recall that throws counts as a miss instead of aborting the run", async () => {
  const result = await scoreRecall(tiny, async (query) => {
    if (query === "fruit") throw new Error("embedder down");
    return ["b"];
  });
  expect(result.score).toBe(0.5);
  expect(result.failed).toEqual(["q1"]);
});

test("the threshold is 0.8 and the score file carries the result and a timestamp", async () => {
  const dir = mkdtempSync(join(tmpdir(), "recall-score-"));
  dirs.push(dir);
  const path = join(dir, "last-score.json");
  const result = await scoreRecall(tiny, async () => ["a", "b"]);
  await writeRecallScore(path, result, new FakeClock(0));
  const written = JSON.parse(readFileSync(path, "utf8"));
  expect(RECALL_THRESHOLD).toBe(0.8);
  expect(written).toMatchObject({ score: 1, total: 2, threshold: 0.8, meetsThreshold: true });
  expect(typeof written.writtenAt).toBe("string");
});

test("the seeded harness answers queries from the real Recall path, scoped to the seeded memories", async () => {
  const suite = await loadRecallSuite(SUITE_PATH);
  const harness = await createSeededRecall({ suite, embedder: new FakeEmbedder(), version: EVAL_EMBEDDING_VERSION });
  try {
    const ids = await harness.recall("Which languages can the user communicate in?");
    const seeded = new Set(suite.memories.map((m) => m.id));
    expect(ids.length).toBeGreaterThan(0);
    expect(ids.length).toBeLessThanOrEqual(RECALL_K);
    for (const id of ids) expect(seeded.has(id)).toBe(true);
    const result = await scoreRecall(suite, harness.recall);
    expect(result.total).toBe(suite.queries.length);
    expect(result.score).toBeGreaterThanOrEqual(0);
  } finally {
    harness.close();
  }
});
