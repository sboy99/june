import { expect, test } from "bun:test";
import { isAbsolute, join, resolve } from "node:path";

import { ApiClient } from "@app/cli/client.ts";
import { loadConfig } from "@june/config";
import { SystemClock } from "@june/platform";

import { liveEnabled } from "../run.ts";
import { createTaskRunner, hostWorkspaces, type TaskApi } from "./task-harness.ts";
import { loadTasks, scoreTasks, TASKS_THRESHOLD, writeTaskScore } from "./task-suite.ts";

const DEFAULT_API_URL = "http://127.0.0.1:3000";
const DEFAULT_USER_ID = "local";
const REPO_ROOT = resolve(import.meta.dir, "../..");
const PER_TASK_TIMEOUT_MS = 180_000;
const TASK_COUNT_UPPER_BOUND = 50;
const TIMEOUT_MS = PER_TASK_TIMEOUT_MS * TASK_COUNT_UPPER_BOUND;

function cliApi(apiUrl: string): TaskApi {
  const client = new ApiClient(apiUrl);
  return {
    createSession: () => client.createSession(),
    sendMessage: (sessionId, content) => client.sendMessage(sessionId, content),
    answerApproval: (sessionId, approvalId, decision) =>
      client.answerApproval(approvalId, sessionId, decision),
  };
}

/** Relative roots are relative to the repo root, where the API runs, not to this directory. */
function workspaceRoot(): string {
  const root = loadConfig().workspaceRoot;
  return isAbsolute(root) ? root : join(REPO_ROOT, root);
}

// Needs a running API (`bun run dev:api`) with the real model and the built Sandbox image, started with the
// same JUNE_USER_ID and JUNE_WORKSPACE_ROOT as this process. Not part of the blocking tier.
test.skipIf(!liveEnabled())(
  `live task suite scores at least ${TASKS_THRESHOLD}`,
  async () => {
    const apiUrl = process.env.JUNE_API_URL ?? DEFAULT_API_URL;
    const userId = process.env.JUNE_USER_ID ?? DEFAULT_USER_ID;
    const tasks = await loadTasks(join(import.meta.dir, "tasks.json"));
    const runner = createTaskRunner(cliApi(apiUrl), hostWorkspaces(workspaceRoot(), userId));
    const result = await scoreTasks(tasks, runner);
    await writeTaskScore(join(import.meta.dir, "last-score.json"), result, new SystemClock());
    // Context engineering tracks the task score and tool recall (the tool a task needed was offered up front).
    const { score, toolRecall, missedTools } = result;
    await writeTaskScore(
      join(import.meta.dir, "last-context-score.json"),
      { score, toolRecall, missedTools },
      new SystemClock(),
    );
    if (result.failed.length > 0)
      process.stderr.write(`task suite failed tasks: ${result.failed.join(", ")}\n`);
    expect(result.score).toBeGreaterThanOrEqual(TASKS_THRESHOLD);
  },
  TIMEOUT_MS,
);
