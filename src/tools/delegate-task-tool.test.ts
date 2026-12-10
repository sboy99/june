import { expect, test } from "bun:test";

import { fakeClock, fakePrompts } from "@june/core";
import type {
  Delegation,
  Envelope,
  ILoopRunner,
  IToolCallRepository,
  ITraceSpan,
  LoopEvent,
  Policy,
  ToolCallRecord,
} from "@june/core";

import { DelegateTaskTool } from "./delegate-task-tool.ts";

const envelope: Envelope = { userId: "u", sessionId: "s", traceId: "t", principal: "user" };
const CLOCK_MS = Date.parse("2026-02-03T04:05:06.000Z");
const policy: Policy = {
  principal: "subagent",
  grant: [],
  budgets: { maxSteps: 4, maxTokens: 100, maxCostUsd: 1, maxWallMs: 1000, approvalTimeoutMs: 1000 },
};
const parentRow = { id: "p1", messageId: "m1" } as ToolCallRecord;

function build(events: readonly LoopEvent[], failAfter = false) {
  const charged: { tokens: number; costUsd: number }[] = [];
  const inserted: ToolCallRecord[] = [];
  const toolCalls = {
    findById: async () => parentRow,
    insert: async (row: ToolCallRecord) => void inserted.push(row),
    recordOutcome: async () => true,
  } as unknown as IToolCallRepository;
  const loop: ILoopRunner = {
    run: async function* () {
      yield* events;
      if (failAfter) throw new Error("aborted");
    },
  };
  const delegation: Delegation = {
    policy,
    toolCallId: "p1",
    span: {} as ITraceSpan,
    childBudgets: (cap) => cap,
    charge: (spend) => void charged.push(spend),
  };
  const tool = new DelegateTaskTool({
    loop: () => loop,
    prompts: fakePrompts(),
    subagentPolicy: policy,
    toolCalls,
    intersectGrants: () => [],
    clock: fakeClock(CLOCK_MS),
  });
  const run = () => tool.execute({ task: "t" }, envelope, { delegation });
  return { run, charged, inserted };
}

const done = (stopReason: "end" | "budget_tokens"): LoopEvent => ({
  type: "done",
  stopReason,
  steps: 1,
  model: "m",
  usage: { inputTokens: 5, outputTokens: 2 },
  costUsd: 0.25,
});
const call = (): LoopEvent => ({
  type: "tool_call",
  call: { callId: "c1", toolName: "files.list", args: {} },
  verdict: "allow",
  recordId: "r1",
});

test("a child that stops on a budget is marked in the result the parent sees", async () => {
  const { run } = build([{ type: "delta", text: "partial" }, done("budget_tokens")]);

  const result = await run();

  expect(result.output).toStartWith("sub-agent stopped: budget_tokens");
  expect(result.output).toContain("partial");
});

test("a child that ends normally is not marked", async () => {
  const { run } = build([{ type: "delta", text: "fine" }, done("end")]);

  expect((await run()).output).toBe("fine");
});

test("a child cut off mid-run still has its spend so far charged to the parent", async () => {
  const spent: LoopEvent = {
    type: "tool_result",
    callId: "c1",
    result: { ok: true, output: "x" },
    ran: true,
    costUsd: 0.1,
  };
  const { run, charged } = build([call(), spent], true);

  await expect(run()).rejects.toThrow("aborted");

  expect(charged).toEqual([{ tokens: 0, costUsd: 0.1 }]);
});

test("child Tool call rows are stamped by the injected clock", async () => {
  const { run, inserted } = build([call(), done("end")]);

  await run();

  expect(inserted[0]?.createdAt).toBe("2026-02-03T04:05:06.000Z");
  expect(inserted[0]?.parentToolCallId).toBe("p1");
});
