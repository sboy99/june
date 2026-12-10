import { afterEach, beforeEach, expect, test } from "bun:test";

import {
  type Budgets,
  estimateTokens,
  estimateToolSpecsTokens,
  type ModelMessage,
  sha256Hex,
  type StopReason,
} from "@june/core";
import { FakeModelGateway, type FakeStep } from "@june/gateway";
import { JuneDb } from "@june/store";

import { createEvalApp } from "../support/eval-app.ts";

const USER_ID = "budgeted";
const BASE_BUDGETS: Budgets = {
  maxSteps: 50,
  maxTokens: 1_000_000,
  maxCostUsd: 100,
  maxWallMs: 60_000,
  approvalTimeoutMs: 1000,
};
const usage = (inputTokens: number, outputTokens: number): FakeStep => ({
  type: "usage",
  model: "priced",
  usage: { inputTokens, outputTokens },
});
const listCall = (callId: string): FakeStep => ({
  type: "tool_call",
  callId,
  toolName: "files.list",
  args: { path: "." },
});
const loopStep = (n: number, extra: readonly FakeStep[] = [], tokens = usage(1, 1)): FakeStep[] => [
  listCall(`c${n}`),
  ...extra,
  tokens,
];
const runaway = (count: number, extra: readonly FakeStep[] = [], tokens = usage(1, 1)) =>
  Array.from({ length: count }, (_, n) => loopStep(n, extra, tokens));

let db: JuneDb;
beforeEach(() => {
  db = JuneDb.open(":memory:");
});
afterEach(() => db.close());

async function turn(
  steps: readonly (readonly FakeStep[])[],
  options: {
    budgets?: Partial<Budgets>;
    prices?: Record<string, { inputPerMillion: number; outputPerMillion: number }>;
    warn?: (message: string) => void;
    window?: { windowTokens: number; reserveTokens: number };
  } = {},
) {
  const gateway = FakeModelGateway.steps(steps);
  const evalApp = await createEvalApp({
    db,
    userId: USER_ID,
    gateway,
    sandbox: { files: { "/work/a.txt": "1" } },
    budgets: { ...BASE_BUDGETS, ...options.budgets },
    ...(options.prices ? { prices: options.prices } : {}),
    ...(options.warn ? { warn: options.warn } : {}),
    ...(options.window ? { window: options.window } : {}),
  });
  const created = await evalApp.app.request("/sessions", { method: "POST" });
  const { sessionId } = (await created.json()) as { sessionId: string };
  const res = await evalApp.app.request(`/sessions/${sessionId}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ content: "go" }),
  });
  const text = await res.text();
  const events = text
    .split("\n\n")
    .filter((b) => b.trim() !== "")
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
  return {
    ...evalApp,
    gateway,
    events,
    done: events.at(-1)!,
    deltas: events.filter((e) => e.event === "delta"),
  };
}

const stoppedRows = () => db.rows("audit_log").filter((r) => r.action === "loop.stopped");

async function expectStop(reason: StopReason, result: Awaited<ReturnType<typeof turn>>) {
  expect(result.done.event).toBe("done");
  expect(result.done.data.stopReason).toBe(reason);
  const rows = stoppedRows();
  expect(rows).toHaveLength(1);
  expect(rows[0]!.payload_hash).toBe(await sha256Hex(reason));
}

test("a runaway Loop stops at the step cap with a closing text", async () => {
  const result = await turn(runaway(10), { budgets: { maxSteps: 3 } });

  await expectStop("budget_steps", result);
  expect(result.done.data.steps).toBe(3);
  expect(result.deltas.map((d) => d.data.text).join("")).toContain("step limit");
});

test("a runaway Loop stops at the token cap", async () => {
  const result = await turn(runaway(10, [], usage(30, 10)), { budgets: { maxTokens: 100 } });

  await expectStop("budget_tokens", result);
  expect(result.done.data.steps).toBe(3);
  expect(result.deltas.map((d) => d.data.text).join("")).toContain("token limit");
});

test("a runaway Loop stops at the cost cap and stores the real cost on the tool call rows", async () => {
  const prices = { priced: { inputPerMillion: 1_000_000, outputPerMillion: 1_000_000 } };
  const result = await turn(runaway(10, [], usage(1, 1)), { prices, budgets: { maxCostUsd: 5 } });

  await expectStop("budget_cost", result);
  expect(result.done.data.steps).toBe(3);
  const costs = db.rows("tool_calls").map((r) => Number(r.cost_usd));
  // Steps 1 and 2 ran their call at USD 2 each; step 3 tripped the cap before its call ran.
  expect(costs.slice(0, 2)).toEqual([2, 2]);
  expect(result.deltas.map((d) => d.data.text).join("")).toContain("cost limit");
});

test("a runaway Loop stops at the wall-clock cap", async () => {
  const slow: FakeStep = { delayMs: 40 };
  const result = await turn(runaway(10, [slow]), { budgets: { maxWallMs: 100 } });

  await expectStop("budget_time", result);
  expect(result.deltas.map((d) => d.data.text).join("")).toContain("time limit");
});

test("a Loop that ends on its own is recorded as stopped with reason end", async () => {
  const result = await turn([[{ type: "delta", text: "hi" }, usage(1, 1)]]);

  await expectStop("end", result);
});

test("token counts fall back to the estimator when the provider reports no usage", async () => {
  // 40 chars of text is 10 estimated output tokens, plus the estimated input; the cap is far below the input.
  const noUsage = (n: number): FakeStep[] => [listCall(`n${n}`)];
  const result = await turn(
    Array.from({ length: 10 }, (_, n) => noUsage(n)),
    { budgets: { maxTokens: 20 } },
  );

  expect(result.done.data.stopReason).toBe("budget_tokens");
  expect(Number((result.done.data.usage as { inputTokens: number }).inputTokens)).toBeGreaterThan(
    0,
  );
});

test("an unknown model price counts as zero and is logged exactly once per process", async () => {
  const warnings: string[] = [];
  const result = await turn(runaway(4, [], usage(10, 10)), {
    budgets: { maxSteps: 4 },
    warn: (message) => warnings.push(message),
  });

  expect(result.done.data.stopReason).toBe("budget_steps");
  expect(warnings).toHaveLength(1);
  expect(warnings[0]).toContain("priced");
  expect(db.rows("tool_calls").map((r) => Number(r.cost_usd))).toEqual([0, 0, 0, 0]);
});

test("old tool results are elided once the context passes the threshold, the newest stays", async () => {
  const bigFile = "y".repeat(4000);
  const gateway = FakeModelGateway.steps([
    [
      { type: "tool_call", callId: "r1", toolName: "files.read", args: { path: "big.txt" } },
      usage(1, 1),
    ],
    [
      { type: "tool_call", callId: "r2", toolName: "files.read", args: { path: "big.txt" } },
      usage(1, 1),
    ],
    [
      { type: "tool_call", callId: "r3", toolName: "files.read", args: { path: "big.txt" } },
      usage(1, 1),
    ],
    [{ type: "delta", text: "done" }, usage(1, 1)],
  ]);
  const evalApp = await createEvalApp({
    db,
    userId: USER_ID,
    gateway,
    sandbox: { files: { "/work/big.txt": bigFile } },
    budgets: BASE_BUDGETS,
    window: { windowTokens: 6000, reserveTokens: 4000 },
  });
  const created = await evalApp.app.request("/sessions", { method: "POST" });
  const { sessionId } = (await created.json()) as { sessionId: string };
  const res = await evalApp.app.request(`/sessions/${sessionId}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ content: "go" }),
  });
  await res.text();

  const last = gateway.calls.at(-1)!.request.messages;
  const toolContents = last.flatMap((m: ModelMessage) => (m.role === "tool" ? [m.content] : []));
  expect(toolContents).toHaveLength(3);
  expect(toolContents[0]).toMatch(/^\[result elided, \d+ chars\]$/);
  expect(toolContents[1]).toMatch(/^\[result elided, \d+ chars\]$/);
  expect(toolContents[2]).toContain("y".repeat(1000));
});

test("exit criterion 2: one tool result larger than the window is truncated, so the input never exceeds window − reserve", async () => {
  const hugeFile = "z".repeat(12_000);
  const window = { windowTokens: 6000, reserveTokens: 4000 };
  const gateway = FakeModelGateway.steps([
    [
      { type: "tool_call", callId: "r1", toolName: "files.read", args: { path: "huge.txt" } },
      usage(1, 1),
    ],
    [{ type: "delta", text: "done" }, usage(1, 1)],
  ]);
  const evalApp = await createEvalApp({
    db,
    userId: USER_ID,
    gateway,
    sandbox: { files: { "/work/huge.txt": hugeFile } },
    budgets: BASE_BUDGETS,
    window,
  });
  const created = await evalApp.app.request("/sessions", { method: "POST" });
  const { sessionId } = (await created.json()) as { sessionId: string };
  const res = await evalApp.app.request(`/sessions/${sessionId}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ content: "go" }),
  });
  await res.text();

  expect(gateway.calls).toHaveLength(2);
  for (const { request } of gateway.calls) {
    const input = request.messages.reduce(
      (sum, m) =>
        sum +
        estimateTokens(
          m.content + (m.role === "assistant" && m.toolCalls ? JSON.stringify(m.toolCalls) : ""),
        ),
      0,
    );
    expect(input + estimateToolSpecsTokens(request.tools ?? [])).toBeLessThanOrEqual(
      window.windowTokens - window.reserveTokens,
    );
  }
  const result = gateway.calls[1]!.request.messages.find((m) => m.role === "tool")!.content;
  expect(result).toContain("[result truncated, ");
  expect(result).toEndWith("</tool_result>");
});

test("a tool execution that keeps failing comes back to the model as ok:false with safe text", async () => {
  const gateway = FakeModelGateway.steps([
    [
      { type: "tool_call", callId: "f1", toolName: "files.read", args: { path: "missing.txt" } },
      usage(1, 1),
    ],
    [{ type: "delta", text: "sorry" }, usage(1, 1)],
  ]);
  const evalApp = await createEvalApp({ db, userId: USER_ID, gateway, budgets: BASE_BUDGETS });
  const created = await evalApp.app.request("/sessions", { method: "POST" });
  const { sessionId } = (await created.json()) as { sessionId: string };
  const res = await evalApp.app.request(`/sessions/${sessionId}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ content: "go" }),
  });
  const text = await res.text();

  expect(text).toContain('"ok":false');
  expect(text).toContain("Tool failed");
  const toolMessage = gateway.calls[1]!.request.messages.find((m) => m.role === "tool");
  expect(toolMessage!.content).toContain("Tool failed");
});
