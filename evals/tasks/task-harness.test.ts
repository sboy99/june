import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { ServerEvent } from "@app/cli/client.ts";
import { parseSse } from "@app/cli/sse.ts";
import { FakeModelGateway, type FakeStep } from "@june/gateway";
import { JuneDb } from "@june/store";

import { createEvalApp } from "../support/eval-app.ts";
import {
  createTaskRunner,
  hostWorkspaces,
  type TaskApi,
  type TaskWorkspaces,
} from "./task-harness.ts";
import { scoreTasks, type Task } from "./task-suite.ts";

const USER_ID = "task-user";
const USAGE = { type: "usage", model: "fake", usage: { inputTokens: 2, outputTokens: 2 } } as const;
const SETTLE_MS = 50;

let db: JuneDb;
const cleanup: string[] = [];
beforeEach(() => {
  db = JuneDb.open(":memory:");
});
afterEach(async () => {
  await Bun.sleep(SETTLE_MS);
  db.close();
  while (cleanup.length > 0) rmSync(cleanup.pop()!, { recursive: true, force: true });
});

const call = (toolName: string, args: Record<string, unknown>): FakeStep => ({
  type: "tool_call",
  callId: "call_1",
  toolName,
  args,
});
const turn = (...steps: FakeStep[]): readonly FakeStep[] => [...steps, USAGE];
const say = (text: string): readonly FakeStep[] => turn({ type: "delta", text });

const task = (overrides: Partial<Task>): Task => ({
  id: "t",
  category: "single",
  prompt: "do it",
  files: {},
  checks: [{ type: "file-equals", path: "out.txt", content: "done" }],
  reference: {},
  ...overrides,
});

/** The production API app in-process, over a FakeSandbox the harness seeds and reads. */
async function setup(steps: readonly (readonly FakeStep[])[]) {
  const gateway = FakeModelGateway.steps(steps);
  const evalApp = await createEvalApp({ db, userId: USER_ID, gateway });
  const api: TaskApi = {
    async createSession() {
      const response = await evalApp.app.request("/sessions", { method: "POST" });
      return ((await response.json()) as { sessionId: string }).sessionId;
    },
    async *sendMessage(sessionId, content) {
      const response = await evalApp.app.request(`/sessions/${sessionId}/messages`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ content }),
      });
      for await (const frame of parseSse(response.body!)) {
        yield { event: frame.event, data: JSON.parse(frame.data) } as ServerEvent;
      }
    },
    async answerApproval(sessionId, approvalId, decision) {
      await evalApp.app.request(`/approvals/${approvalId}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ decision, sessionId }),
      });
    },
  };
  const workspaces: TaskWorkspaces = {
    async seed(sessionId, files) {
      const sandbox = evalApp.sandboxes.sandbox(USER_ID, sessionId);
      for (const [path, content] of Object.entries(files)) await sandbox.writeFile(path, content);
    },
    async read(sessionId, path) {
      return evalApp.sandboxes
        .sandbox(USER_ID, sessionId)
        .readFile(path)
        .catch(() => undefined);
    },
  };
  return { gateway, runner: createTaskRunner(api, workspaces) };
}

test("the harness approves a file write so the task can change the workspace", async () => {
  const { runner } = await setup([
    turn(call("files.write", { path: "out.txt", content: "done" })),
    say("Written."),
  ]);

  const result = await scoreTasks([task({})], runner);

  expect(result).toMatchObject({ passed: 1, total: 1, failed: [] });
  expect(db.rows("approvals")).toMatchObject([{ status: "approved" }]);
});

test("the seeded workspace is there for the model to read, and the reply is what the check sees", async () => {
  const { gateway, runner } = await setup([
    turn(call("files.read", { path: "package.json" })),
    say("The version is 4.2.7"),
  ]);
  const t = task({
    files: { "package.json": '{"version": "4.2.7"}' },
    checks: [{ type: "reply-contains", values: ["4.2.7"] }],
  });

  const result = await scoreTasks([t], runner);

  expect(result.passed).toBe(1);
  const toolMessages = gateway.calls[1]!.request.messages.flatMap((m) =>
    m.role === "tool" ? [m.content] : [],
  );
  expect(toolMessages.join("")).toContain("4.2.7");
});

test("the harness records the tools offered to the Turn and the tools it called, for tool recall", async () => {
  const { runner } = await setup([turn(call("files.read", { path: "notes.txt" })), say("ok")]);

  const outcome = await runner(
    task({ prompt: "read my notes files", files: { "notes.txt": "x" } }),
  );

  expect(outcome.offeredTools).toContain("files.read");
  expect(outcome.calledTools).toEqual(["files.read"]);
});

test("a task whose work was not done fails its check", async () => {
  const { runner } = await setup([say("I did nothing.")]);

  const result = await scoreTasks([task({})], runner);

  expect(result).toMatchObject({ passed: 0, failed: ["t"], meetsThreshold: false });
});

test("a Turn that ends in an error event counts as a failure", async () => {
  const { runner } = await setup([[{ fail: new Error("provider down") }]]);

  const result = await scoreTasks(
    [task({ checks: [{ type: "file-absent", path: "out.txt" }] })],
    runner,
  );

  expect(result.failed).toEqual(["t"]);
});

test("each task runs in its own Session so workspaces do not leak between tasks", async () => {
  const { runner } = await setup([
    turn(call("files.write", { path: "out.txt", content: "done" })),
    say("ok"),
    say("nothing to do"),
  ]);
  const second = task({ id: "u", checks: [{ type: "file-exists", path: "out.txt" }] });

  const result = await scoreTasks([task({}), second], runner);

  expect(result.failed).toEqual(["u"]);
});

test("hostWorkspaces seeds and reads the Session's directory under the workspace root, and refuses paths that escape it", async () => {
  const root = mkdtempSync(join(tmpdir(), "june-ws-"));
  cleanup.push(root);
  const workspaces = hostWorkspaces(root, USER_ID);

  await workspaces.seed("s1", { "a/b.txt": "hi" });

  expect(await workspaces.read("s1", "a/b.txt")).toBe("hi");
  expect(await workspaces.read("s1", "missing.txt")).toBeUndefined();
  mkdirSync(join(root, USER_ID), { recursive: true });
  writeFileSync(join(root, USER_ID, "secret.txt"), "no");
  expect(await workspaces.read("s1", "../secret.txt")).toBeUndefined();
  await expect(workspaces.seed("s1", { "../escape.txt": "x" })).rejects.toThrow();
});
