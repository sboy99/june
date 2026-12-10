import { afterEach, beforeEach, expect, test } from "bun:test";

import { defaultUserPolicy } from "@june/config";
import type { Budgets, Envelope, ITool, Policy, ToolContext, ToolResult } from "@june/core";
import { FakeModelGateway, type FakeStep } from "@june/gateway";
import { JuneDb } from "@june/store";

import { createEvalApp } from "../support/eval-app.ts";

const USER_ID = "failing";
const USAGE = { type: "usage", model: "fake", usage: { inputTokens: 2, outputTokens: 2 } } as const;
const BUDGETS: Budgets = {
  maxSteps: 12,
  maxTokens: 60_000,
  maxCostUsd: 0.5,
  maxWallMs: 60_000,
  approvalTimeoutMs: 60_000,
};
const SLOW_MS = 3000;
const FAST_MS = 1500;
const WALL_MS = 150;
const POLL_MS = 5;
const SHELL: FakeStep = {
  type: "tool_call",
  callId: "c1",
  toolName: "shell",
  args: { command: "true" },
};
const DONE: readonly FakeStep[] = [{ type: "delta", text: "done" }, USAGE];

let db: JuneDb;
beforeEach(() => {
  db = JuneDb.open(":memory:");
});
afterEach(() => db.close());

interface Event {
  readonly event: string;
  readonly data: Record<string, unknown>;
}

const parse = (text: string): Event[] =>
  text
    .split("\n\n")
    .filter((block) => block.trim() !== "")
    .map((block) => ({
      event: block
        .split("\n")
        .find((l) => l.startsWith("event: "))!
        .slice(7),
      data: JSON.parse(
        block
          .split("\n")
          .find((l) => l.startsWith("data: "))!
          .slice(6),
      ) as Record<string, unknown>,
    }));

/** A tool that runs until its signal aborts (or SLOW_MS), and records that it was told to stop. */
function slowTool(): ITool & { aborted: boolean } {
  const tool = {
    name: "slow",
    description: "waits",
    risk: "low" as const,
    toolset: "test",
    parameters: {},
    aborted: false,
    execute: (_args: unknown, _envelope: Envelope, ctx?: ToolContext) =>
      new Promise<ToolResult>((resolve) => {
        const timer = setTimeout(() => resolve({ ok: true, output: "finished" }), SLOW_MS);
        ctx?.signal?.addEventListener("abort", () => {
          tool.aborted = true;
          clearTimeout(timer);
          resolve({ ok: false, output: "aborted" });
        });
      }),
  };
  return tool;
}

interface TurnOptions {
  readonly budgets?: Partial<Budgets>;
  readonly extraTools?: readonly ITool[];
  readonly policy?: Policy;
  /** Approves every Approval this long after it opens. Unset: nobody answers. */
  readonly approveAfterMs?: number;
}

async function turn(steps: readonly (readonly FakeStep[])[], options: TurnOptions = {}) {
  const evalApp = await createEvalApp({
    db,
    userId: USER_ID,
    gateway: FakeModelGateway.steps(steps),
    budgets: { ...BUDGETS, ...options.budgets },
    sandbox: { script: { true: { exitCode: 0, stdout: "", stderr: "" } } },
    ...(options.extraTools ? { extraTools: options.extraTools } : {}),
    ...(options.policy ? { policy: options.policy } : {}),
  });
  const created = await evalApp.app.request("/sessions", { method: "POST" });
  const { sessionId } = (await created.json()) as { sessionId: string };
  const startedAt = Date.now();
  const response = await evalApp.app.request(`/sessions/${sessionId}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ content: "go" }),
  });
  const approving =
    options.approveAfterMs === undefined
      ? undefined
      : approveWhenPending(evalApp, sessionId, options.approveAfterMs);
  const events = parse(await response.text());
  await approving;
  return { evalApp, events, elapsedMs: Date.now() - startedAt };
}

async function approveWhenPending(
  evalApp: Awaited<ReturnType<typeof createEvalApp>>,
  sessionId: string,
  delayMs: number,
): Promise<void> {
  for (;;) {
    const pending = db.rows("approvals").find((r) => r.status === "pending");
    if (pending) {
      await Bun.sleep(delayMs);
      await evalApp.app.request(`/approvals/${String(pending.id)}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ decision: "approve", sessionId }),
      });
      return;
    }
    await Bun.sleep(POLL_MS);
  }
}

const slowPolicy = (): Policy => ({
  ...defaultUserPolicy({ ...BUDGETS, maxWallMs: WALL_MS }),
  grant: [{ tool: "slow", verdict: "allow" }],
});

test("an invalid tool call is denied through Gate 2: an audit row and a tool_calls verdict, never a tool run", async () => {
  const bad: FakeStep = {
    type: "tool_call",
    callId: "c1",
    toolName: "files.list",
    args: {},
    argsError: "not valid JSON",
  };
  const { events } = await turn([
    [bad, USAGE],
    [{ type: "delta", text: "ok" }, USAGE],
  ]);

  expect(db.rows("audit_log").filter((r) => r.action === "tool.denied")).toHaveLength(1);
  expect(db.rows("tool_calls")).toMatchObject([{ tool: "files.list", verdict: "deny" }]);
  expect(events.find((e) => e.event === "tool_result")?.data).toMatchObject({ ok: false });
});

test("a model stream that outlasts the wall-clock budget is cut off with budget_time", async () => {
  const hang: FakeStep[] = [
    { type: "delta", text: "thinking" },
    { delayMs: SLOW_MS },
    { type: "delta", text: " more" },
    USAGE,
  ];
  const { events, elapsedMs } = await turn([hang], { budgets: { maxWallMs: WALL_MS } });

  expect(events.at(-1)).toMatchObject({ event: "done", data: { stopReason: "budget_time" } });
  expect(elapsedMs).toBeLessThan(FAST_MS);
  expect(
    events
      .filter((e) => e.event === "delta")
      .map((e) => e.data.text)
      .join(""),
  ).not.toContain(" more");
});

test("a tool call that outlasts the wall-clock budget is aborted through its signal, with budget_time", async () => {
  const tool = slowTool();
  const call: FakeStep = { type: "tool_call", callId: "c1", toolName: "slow", args: {} };
  const { events, elapsedMs } = await turn(
    [
      [call, USAGE],
      [{ type: "delta", text: "never" }, USAGE],
    ],
    {
      extraTools: [tool],
      policy: slowPolicy(),
      budgets: { maxWallMs: WALL_MS },
    },
  );

  expect(events.at(-1)).toMatchObject({ event: "done", data: { stopReason: "budget_time" } });
  expect(events.find((e) => e.event === "tool_result")?.data).toMatchObject({ ok: false });
  expect(tool.aborted).toBe(true);
  expect(elapsedMs).toBeLessThan(FAST_MS);
});

test("time spent waiting for an Approval does not count against the wall-clock budget", async () => {
  const { events } = await turn([[SHELL, USAGE], DONE], {
    budgets: { maxWallMs: WALL_MS },
    approveAfterMs: WALL_MS * 3,
  });

  expect(events.at(-1)).toMatchObject({ event: "done", data: { stopReason: "end" } });
});

test("a Loop-level failure ends the Turn with the error code tool_failed", async () => {
  // The Loop cannot record an Approval without its table: that is the Loop failing, not a tool.
  db.exec("DROP TABLE approvals");
  const { events } = await turn([[SHELL, USAGE], DONE]);

  expect(events.at(-1)).toMatchObject({ event: "error", data: { code: "tool_failed" } });
});

test("a Sandbox command is traced as a sandbox.exec span under its tool span", async () => {
  const { evalApp } = await turn([[SHELL, USAGE], DONE], { approveAfterMs: 0 });

  const toolSpan = evalApp.exporter.spans.find((s) => s.name === "tool.shell");
  const execSpan = evalApp.exporter.spans.find((s) => s.name === "sandbox.exec");
  expect(toolSpan).toBeDefined();
  expect(execSpan?.parentSpanId).toBe(toolSpan?.spanId);
});

test("a tool the registry does not know gets the span name tool.unknown, never the model's name", async () => {
  const ghost: FakeStep = {
    type: "tool_call",
    callId: "c1",
    toolName: "sk-test-CANARY-ghost-0123456789abcdef",
    args: {},
  };
  const policy: Policy = { ...slowPolicy(), grant: [{ tool: ghost.toolName, verdict: "allow" }] };
  const { evalApp } = await turn([[ghost, USAGE], DONE], { policy });

  const names = evalApp.exporter.spans.map((s) => s.name);
  expect(names).toContain("tool.unknown");
  expect(names.some((n) => n.includes("CANARY"))).toBe(false);
});
