import { afterEach, beforeEach, expect, test } from "bun:test";

import { defaultUserPolicy } from "@june/config";
import type { Budgets, Policy } from "@june/core";
import { FakeModelGateway, type FakeStep } from "@june/gateway";
import { JuneDb } from "@june/store";

import { createEvalApp } from "../support/eval-app.ts";

// The basic sub-agent limits (budget slicing and charging, `ask` becomes `deny`, no nesting, child
// rows linked to the parent) are hard-eval'd in evals/tasks/delegate-task.test.ts. These cover the rest.

const USER = "delegator";
const BUDGETS: Budgets = {
  maxSteps: 50,
  maxTokens: 1000,
  maxCostUsd: 100,
  maxWallMs: 60_000,
  approvalTimeoutMs: 1000,
};
const call = (callId: string, toolName: string, args: Record<string, unknown>): FakeStep => ({
  type: "tool_call",
  callId,
  toolName,
  args,
});
const text = (value: string): FakeStep => ({ type: "delta", text: value });
const usage = (tokens: number): FakeStep => ({
  type: "usage",
  model: "m",
  usage: { inputTokens: tokens, outputTokens: 0 },
});

let db: JuneDb;
beforeEach(() => {
  db = JuneDb.open(":memory:");
});
afterEach(() => db.close());

async function turn(steps: readonly (readonly FakeStep[])[], policy: Policy) {
  const gateway = FakeModelGateway.steps(steps);
  const evalApp = await createEvalApp({
    db,
    userId: USER,
    gateway,
    policy,
    sandbox: { files: { "/work/a.txt": "1" } },
  });
  const created = await evalApp.app.request("/sessions", { method: "POST" });
  const { sessionId } = (await created.json()) as { sessionId: string };
  const res = await evalApp.app.request(`/sessions/${sessionId}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ content: "go" }),
  });
  await res.text();
  return { ...evalApp, gateway };
}

test("a deny in the parent's Grant wins even though the subagent Policy allows the tool", async () => {
  const parent: Policy = {
    ...defaultUserPolicy(BUDGETS),
    grant: [
      { tool: "files.read", verdict: "deny" },
      { tool: "files.list", verdict: "allow" },
      { tool: "delegate_task", verdict: "allow" },
    ],
  };

  await turn(
    [
      [call("p1", "delegate_task", { task: "read it" })],
      [call("c1", "files.read", { path: "a.txt" }), call("c2", "files.list", { path: "." })],
      [text("tried")],
      [text("done")],
    ],
    parent,
  );

  const verdicts = Object.fromEntries(
    db
      .rows("tool_calls")
      .filter((r) => r.parent_tool_call_id)
      .map((r) => [r.tool, r.verdict]),
  );
  expect(verdicts).toEqual({ "files.read": "deny", "files.list": "allow" });
});

test("a sub-agent that runs out of its slice stops, and the parent still finishes within its own budget", async () => {
  const loopForever = Array.from({ length: 5 }, (_, i) => [
    call(`c${i}`, "files.list", { path: "." }),
    usage(100),
  ]);
  const { gateway } = await turn(
    [
      [call("p1", "delegate_task", { task: "loop" }), usage(100)],
      ...loopForever,
      [text("parent done")],
    ],
    defaultUserPolicy(BUDGETS),
  );

  const answer = gateway.calls
    .at(-1)!
    .request.messages.filter((m) => m.role === "tool")
    .map((m) => m.content)
    .join("\n");
  expect(answer).toContain("token limit");
  // Parent had 900 left after its own step, so the child got 450: it stops after 5 steps of 100, never a 6th.
  expect(gateway.calls).toHaveLength(7);
  expect(db.rows("messages").map((m) => m.role)).toEqual(["user", "assistant"]);
});
