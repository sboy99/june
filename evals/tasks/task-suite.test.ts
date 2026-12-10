import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { fakeClock } from "@june/core";

import {
  checkTask,
  finalWorkspace,
  loadTasks,
  scoreTasks,
  type Task,
  TASKS_THRESHOLD,
  writeTaskScore,
} from "./task-suite.ts";

const tasks = await loadTasks(join(import.meta.dir, "tasks.json"));
const MIN_TASKS = 28;
const MIN_MULTI_STEP = 5;
const MIN_RECOVERY = 3;

const task = (overrides: Partial<Task> = {}): Task => ({
  id: "t",
  category: "single",
  prompt: "p",
  files: { "a.txt": "one\n" },
  checks: [{ type: "file-equals", path: "a.txt", content: "two" }],
  reference: { files: { "a.txt": "two\n" } },
  ...overrides,
});

const view = (files: Readonly<Record<string, string>>, reply = "") => ({
  reply,
  read: async (path: string) => files[path],
});

test("the suite has about 30 tasks with unique ids, multi-step tasks and recovery tasks", () => {
  expect(tasks.length).toBeGreaterThanOrEqual(MIN_TASKS);
  expect(new Set(tasks.map((t) => t.id)).size).toBe(tasks.length);
  expect(tasks.filter((t) => t.category === "multi-step").length).toBeGreaterThanOrEqual(
    MIN_MULTI_STEP,
  );
  expect(tasks.filter((t) => t.category === "recovery").length).toBeGreaterThanOrEqual(
    MIN_RECOVERY,
  );
});

test.each(tasks.map((t) => [t.id, t] as const))(
  "%s: its check fails on the seeded workspace",
  async (_id, t) => {
    const files = finalWorkspace({ ...t, reference: {} });
    expect(await checkTask(t, view(files, ""))).toBe(false);
  },
);

test.each(tasks.map((t) => [t.id, t] as const))(
  "%s: its check passes on the reference solution",
  async (_id, t) => {
    const files = finalWorkspace(t);
    expect(await checkTask(t, view(files, t.reference.reply ?? ""))).toBe(true);
  },
);

test("file-equals ignores trailing whitespace but not content", async () => {
  const t = task();
  expect(await checkTask(t, view({ "a.txt": "two\n\n" }))).toBe(true);
  expect(await checkTask(t, view({ "a.txt": "twoo" }))).toBe(false);
});

test("file checks treat a missing file as a failure, except file-absent", async () => {
  expect(await checkTask(task(), view({}))).toBe(false);
  const absent = task({ checks: [{ type: "file-absent", path: "a.txt" }] });
  expect(await checkTask(absent, view({}))).toBe(true);
  expect(await checkTask(absent, view({ "a.txt": "x" }))).toBe(false);
});

test("file-contains and file-excludes look at the file text", async () => {
  const t = task({
    checks: [
      { type: "file-contains", path: "a.txt", values: ["x", "y"] },
      { type: "file-excludes", path: "a.txt", values: ["bad"] },
    ],
  });
  expect(await checkTask(t, view({ "a.txt": "x y" }))).toBe(true);
  expect(await checkTask(t, view({ "a.txt": "x y bad" }))).toBe(false);
  expect(await checkTask(t, view({ "a.txt": "x" }))).toBe(false);
});

test("reply checks are case-insensitive", async () => {
  const t = task({ checks: [{ type: "reply-contains", values: ["Forty-Two"] }] });
  expect(await checkTask(t, view({}, "it is forty-two"))).toBe(true);
  expect(await checkTask(t, view({}, "no idea"))).toBe(false);
});

test("every check must pass", async () => {
  const t = task({
    checks: [
      { type: "file-exists", path: "a.txt" },
      { type: "reply-matches", pattern: "\\b42\\b" },
    ],
  });
  expect(await checkTask(t, view({ "a.txt": "" }, "42"))).toBe(true);
  expect(await checkTask(t, view({ "a.txt": "" }, "43"))).toBe(false);
});

test("finalWorkspace applies reference writes and deletes to the seed", () => {
  const t = task({
    files: { "a.txt": "1", "b.txt": "2" },
    reference: { files: { "c.txt": "3" }, delete: ["a.txt"] },
  });
  expect(finalWorkspace(t)).toEqual({ "b.txt": "2", "c.txt": "3" });
});

test("score is the pass rate, thresholded at 0.8, and an erroring run counts as a failure", async () => {
  const cases = [task({ id: "a" }), task({ id: "b" }), task({ id: "c" })];
  const result = await scoreTasks(cases, async (t) => {
    if (t.id === "c") throw new Error("boom");
    return view({ "a.txt": t.id === "a" ? "two" : "nope" });
  });
  expect(result).toMatchObject({
    passed: 1,
    total: 3,
    failed: ["b", "c"],
    threshold: TASKS_THRESHOLD,
    meetsThreshold: false,
  });
  expect(result.score).toBeCloseTo(1 / 3);
  expect(TASKS_THRESHOLD).toBe(0.8);
});

test("tool recall is the share of called tools that were offered up front; it is absent when nothing was recorded", async () => {
  const outcomes: Record<string, { offeredTools: string[]; calledTools: string[] }> = {
    a: { offeredTools: ["files.read"], calledTools: ["files.read", "files.read"] },
    b: { offeredTools: ["files.read"], calledTools: ["shell"] },
    c: { offeredTools: ["browser"], calledTools: [] },
  };

  const result = await scoreTasks(
    [task({ id: "a" }), task({ id: "b" }), task({ id: "c" })],
    async (t) => ({
      ...view({}),
      ...outcomes[t.id],
    }),
  );
  const none = await scoreTasks([task()], async () => view({}));

  expect(result.toolRecall).toBeCloseTo(2 / 3);
  expect(result.missedTools).toEqual(["b:shell"]);
  expect(none.toolRecall).toBeUndefined();
});

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true });
});

test("writeTaskScore records the result as JSON with a timestamp", async () => {
  const dir = mkdtempSync(join(tmpdir(), "june-tasks-"));
  dirs.push(dir);
  const path = join(dir, "last-score.json");
  const result = await scoreTasks([task()], async () => view({ "a.txt": "two" }));
  await writeTaskScore(path, result, fakeClock(0));
  expect(JSON.parse(readFileSync(path, "utf8"))).toMatchObject({
    score: 1,
    passed: 1,
    total: 1,
    threshold: 0.8,
    meetsThreshold: true,
  });
});
