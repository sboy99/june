import { expect, test } from "bun:test";
import { isAbsolute, join, resolve } from "node:path";

import { ApiClient } from "@app/cli/client.ts";
import { loadConfig } from "@june/config";
import { SystemClock } from "@june/platform";

import { liveEnabled } from "../run.ts";
import { createTaskRunner, hostWorkspaces, type TaskApi } from "../tasks/task-harness.ts";
import { loadTasks, scoreTasks, writeTaskScore } from "../tasks/task-suite.ts";

const DEFAULT_API_URL = "http://127.0.0.1:3000";
const DEFAULT_USER_ID = "local";
const REPO_ROOT = resolve(import.meta.dir, "../..");
const PER_TASK_TIMEOUT_MS = 180_000;
const TASK_COUNT_UPPER_BOUND = 50;
const SUITE_RUNS = 2;
const TIMEOUT_MS = PER_TASK_TIMEOUT_MS * TASK_COUNT_UPPER_BOUND * SUITE_RUNS;
const DEFAULT_SCORE_TOLERANCE = 0.05;

/** How far the score with Affect on may fall below the score with it off before the test fails. */
const AFFECT_SCORE_TOLERANCE = Number(
  process.env.JUNE_AFFECT_SCORE_TOLERANCE ?? DEFAULT_SCORE_TOLERANCE,
);

function cliApi(apiUrl: string): TaskApi {
  const client = new ApiClient(apiUrl);
  return {
    createSession: () => client.createSession(),
    sendMessage: (sessionId, content) => client.sendMessage(sessionId, content),
    answerApproval: (sessionId, approvalId, decision) =>
      client.answerApproval(approvalId, sessionId, decision),
  };
}

function workspaceRoot(): string {
  const root = loadConfig().workspaceRoot;
  return isAbsolute(root) ? root : join(REPO_ROOT, root);
}

/** One Turn and a thumbs down on it, so the user has Affect (a tone hint) before the suite starts. */
async function seedAffect(apiUrl: string): Promise<void> {
  const client = new ApiClient(apiUrl);
  const sessionId = await client.createSession();
  for await (const event of client.sendMessage(sessionId, "Say hello.")) {
    if (event.event === "meta")
      await client.sendFeedback(sessionId, event.data.turnId, "thumbs_down");
  }
}

/** Removes the user's Affect, so the Context builder adds no tone hint: Affect off for the next run. */
async function resetAffect(apiUrl: string): Promise<void> {
  const response = await fetch(`${apiUrl}/affect`, { method: "DELETE" });
  if (!response.ok)
    throw new Error(`Could not reset Affect: the API returned status ${response.status}.`);
}

// Exit criterion 10. Needs a running API (`bun run dev:api`) with the real model and the built Sandbox image, as for
// the task suite. Runs the suite twice in one run, Affect off (reset) then on (seeded with a thumbs down), records
// both in last-affect-score.json, and fails only when on scores below off by more than the tolerance.
// Not part of the blocking tier.
test.skipIf(!liveEnabled())(
  `with Affect on, the live task suite scores no more than ${AFFECT_SCORE_TOLERANCE} below Affect off`,
  async () => {
    const apiUrl = process.env.JUNE_API_URL ?? DEFAULT_API_URL;
    const userId = process.env.JUNE_USER_ID ?? DEFAULT_USER_ID;
    const tasks = await loadTasks(join(import.meta.dir, "../tasks/tasks.json"));
    const runner = createTaskRunner(cliApi(apiUrl), hostWorkspaces(workspaceRoot(), userId));

    await resetAffect(apiUrl);
    const off = await scoreTasks(tasks, runner);
    await seedAffect(apiUrl);
    const on = await scoreTasks(tasks, runner);

    await writeTaskScore(
      join(import.meta.dir, "last-affect-score.json"),
      { affectOn: on, affectOff: off, tolerance: AFFECT_SCORE_TOLERANCE },
      new SystemClock(),
    );
    process.stderr.write(
      `task suite score: Affect off ${off.score}, Affect on ${on.score} (tolerance ${AFFECT_SCORE_TOLERANCE})\n`,
    );
    if (on.failed.length > 0)
      process.stderr.write(`task suite (Affect on) failed tasks: ${on.failed.join(", ")}\n`);
    expect(on.score).toBeGreaterThanOrEqual(off.score - AFFECT_SCORE_TOLERANCE);
  },
  TIMEOUT_MS,
);
