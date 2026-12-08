import { expect, test } from "bun:test";
import { isAbsolute, join, resolve } from "node:path";
import { answerApproval, createSession, sendFeedback, sendMessage } from "@app/cli/client.ts";
import { liveEnabled } from "../run.ts";
import { createTaskRunner, hostWorkspaces, type TaskApi } from "../tasks/task-harness.ts";
import { TASKS_THRESHOLD, loadTasks, scoreTasks, writeTaskScore } from "../tasks/task-suite.ts";

const DEFAULT_API_URL = "http://127.0.0.1:3000";
const DEFAULT_USER_ID = "local";
const DEFAULT_WORKSPACE_ROOT = "data/workspaces";
const REPO_ROOT = resolve(import.meta.dir, "../..");
const PER_TASK_TIMEOUT_MS = 180_000;
const TASK_COUNT_UPPER_BOUND = 50;
const TIMEOUT_MS = PER_TASK_TIMEOUT_MS * TASK_COUNT_UPPER_BOUND;

function cliApi(apiUrl: string): TaskApi {
  return {
    createSession: () => createSession(apiUrl),
    sendMessage: (sessionId, content) => sendMessage(apiUrl, sessionId, content),
    answerApproval: (sessionId, approvalId, decision) => answerApproval(apiUrl, approvalId, sessionId, decision),
  };
}

function workspaceRoot(): string {
  const root = process.env.JUNE_WORKSPACE_ROOT ?? DEFAULT_WORKSPACE_ROOT;
  return isAbsolute(root) ? root : join(REPO_ROOT, root);
}

/** One Turn and a thumbs down on it, so the user has Affect (a tone hint) before the suite starts. */
async function seedAffect(apiUrl: string): Promise<void> {
  const sessionId = await createSession(apiUrl);
  for await (const event of sendMessage(apiUrl, sessionId, "Say hello.")) {
    if (event.event === "meta") await sendFeedback(apiUrl, sessionId, event.data.turnId, "thumbs_down");
  }
}

// Exit criterion 10. Needs a running API (`bun run dev:api`) with the real model, Affect on (the default) and the
// built Sandbox image, as for the task suite. Records the score in last-affect-score.json; not part of the blocking tier.
test.skipIf(!liveEnabled())(
  `with Affect on, the live task suite still scores at least ${TASKS_THRESHOLD}`,
  async () => {
    const apiUrl = process.env.JUNE_API_URL ?? DEFAULT_API_URL;
    const userId = process.env.JUNE_USER_ID ?? DEFAULT_USER_ID;
    await seedAffect(apiUrl);
    const tasks = await loadTasks(join(import.meta.dir, "../tasks/tasks.json"));
    const runner = createTaskRunner(cliApi(apiUrl), hostWorkspaces(workspaceRoot(), userId));
    const result = await scoreTasks(tasks, runner);
    await writeTaskScore(join(import.meta.dir, "last-affect-score.json"), result);
    if (result.failed.length > 0) process.stderr.write(`task suite (Affect on) failed tasks: ${result.failed.join(", ")}\n`);
    expect(result.score).toBeGreaterThanOrEqual(TASKS_THRESHOLD);
  },
  TIMEOUT_MS,
);
