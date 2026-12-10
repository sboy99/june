import { expect, test } from "bun:test";

import { createLoop } from "@app/api/shared/loop.ts";
import { TEST_WINDOW } from "@app/api/shared/test-loop.ts";
import { ApprovalPause } from "@june/approvals";
import { defaultUserPolicy, unattendedPolicy } from "@june/config";
import { fakeClock, fakeIds } from "@june/core";
import type { Budgets, Envelope, ILoopRunner, LoopEvent, Principal, ToolVerdict } from "@june/core";
import { InProcessEventBus } from "@june/events";
import { FakeModelGateway, type FakeStep } from "@june/gateway";
import { InMemorySpanExporter, Tracer } from "@june/obs";
import { FakeSandboxFactory } from "@june/sandbox";
import { InMemoryApprovalRepository } from "@june/store";

import { RunLoopFactory } from "./runs.ts";
import type { RunsDeps } from "./runs.ts";

const BUDGETS: Budgets = {
  maxSteps: 12,
  maxTokens: 60_000,
  maxCostUsd: 0.5,
  maxWallMs: 120_000,
  approvalTimeoutMs: 300_000,
};
const USAGE = { type: "usage", model: "fake", usage: { inputTokens: 1, outputTokens: 1 } } as const;
const policies = {
  user: defaultUserPolicy(BUDGETS),
  scheduler: unattendedPolicy("scheduler", BUDGETS),
  subagent: unattendedPolicy("subagent", BUDGETS),
};

const CALLS: readonly (readonly [string, Record<string, unknown>])[] = [
  ["files.read", { path: "notes.txt" }],
  ["files.list", { path: "." }],
  ["files.write", { path: "out.txt", content: "x" }],
  ["shell", { command: "ls" }],
  ["browser", { url: "https://example.com" }],
  ["mcp.unknown", {}],
];

const script = (): readonly (readonly FakeStep[])[] => [
  ...CALLS.map(([toolName, args], i): readonly FakeStep[] => [
    { type: "tool_call", callId: `c${i}`, toolName, args },
    USAGE,
  ]),
  [{ type: "delta", text: "done" }, USAGE],
];

async function verdicts(loop: ILoopRunner, principal: Principal): Promise<readonly ToolVerdict[]> {
  const envelope: Envelope = { userId: "u", sessionId: "s", traceId: "t", principal };
  const out: ToolVerdict[] = [];
  const policy = policies[principal];
  for await (const event of loop.run(
    envelope,
    [{ role: "user", content: "go" }],
    policy,
    new AbortController().signal,
  )) {
    if (event.type === "tool_call")
      out.push((event as Extract<LoopEvent, { type: "tool_call" }>).verdict);
  }
  return out;
}

function apiLoop() {
  const audit = { append: async () => {} };
  const events = new InProcessEventBus();
  return createLoop({
    clock: fakeClock(),
    ids: fakeIds(),
    gateway: FakeModelGateway.steps(script()),
    sandboxes: new FakeSandboxFactory({}),
    audit,
    events,
    tracer: new Tracer(new InMemorySpanExporter(), fakeClock()),
    approvals: new ApprovalPause(
      new InMemoryApprovalRepository(),
      audit,
      events,
      fakeClock(),
      fakeIds(),
    ),
    policies,
    outputMaxChars: 8192,
    prices: {},
    warn: () => {},
    window: TEST_WINDOW,
  });
}

function workerLoop() {
  const deps = {
    gateway: FakeModelGateway.steps(script()),
    sandboxes: new FakeSandboxFactory({}),
    policies,
    outputMaxChars: 8192,
    prices: {},
    warn: () => {},
    window: TEST_WINDOW,
  } as unknown as RunsDeps;
  return new RunLoopFactory(deps, {
    clock: fakeClock(),
    ids: fakeIds(),
    audit: { append: async () => {} },
    events: new InProcessEventBus(),
    tracer: new Tracer(new InMemorySpanExporter(), fakeClock()),
  }).create();
}

test("the API and the worker give the same Gate 2 verdicts for the scheduler and subagent Principals", async () => {
  for (const principal of ["scheduler", "subagent"] as const) {
    const fromApi = await verdicts(apiLoop(), principal);
    const fromWorker = await verdicts(workerLoop(), principal);

    expect(fromWorker).toEqual(fromApi);
    expect(fromWorker).toEqual(["allow", "allow", "deny", "deny", "deny", "deny"]);
  }
});

test("an unattended Principal is never offered an Approval, so the worker's pause is never opened", async () => {
  const fromWorker = await verdicts(workerLoop(), "scheduler");

  expect(fromWorker).not.toContain("ask");
});
