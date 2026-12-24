import type { StreamEvent } from "@june/contracts/stream";
import { expect, test } from "vitest";
import { applyEvent } from "../log.ts";
import { at, ran, running, type TurnState, turn } from "./log-fixtures.ts";

const apply = (before: TurnState, events: readonly object[], stopPressed = false) =>
  events.reduce<TurnState>(
    (next, event) => applyEvent(next, event as StreamEvent, { at: at(40), stopPressed }),
    before,
  );

const call = { callId: "a", tool: "route.plan", args: {} };
const pending = running("a");
const streaming = turn({ status: "streaming" });
const cut = (message: string) => ({ message, unsent: false, at: at(40) });
const ENDED_EARLY = "She was cut off before she finished. Retry to ask again.";

type Case = readonly [
  name: string,
  before: TurnState,
  events: readonly object[],
  after: Partial<TurnState>,
];

const cases: readonly Case[] = [
  [
    "meta starts it",
    turn(),
    [{ type: "meta", traceId: "t1" }],
    { status: "streaming", traceId: "t1" },
  ],
  [
    "deltas add to the reply, which is dated by the first",
    turn({ status: "streaming", reply: "We", repliedAt: at(31) }),
    [{ type: "delta", text: " go." }],
    { reply: "We go.", repliedAt: at(31) },
  ],
  [
    "the first delta dates it",
    streaming,
    [{ type: "delta", text: "We" }],
    { reply: "We", repliedAt: at(40) },
  ],
  ["a tool call runs", streaming, [{ type: "tool_call", ...call }], { calls: [pending] }],
  [
    "a result ends its call",
    turn({ calls: [pending] }),
    [{ type: "tool_result", callId: "a", ok: false, output: "no" }],
    { calls: [ran("a", { ok: false, output: "no", running: false })] },
  ],
  [
    "an ask takes the call's place",
    turn({ calls: [pending] }),
    [{ type: "approval_required", approvalId: "p1", ...call, verb: "Plan", target: "it" }],
    {
      calls: [
        {
          ...pending,
          verdict: "ask",
          approvalId: "p1" as never,
          verb: "Plan",
          target: "it",
          scope: undefined,
        },
      ],
    },
  ],
  [
    "a scheduled run's ask is denied, and dated",
    streaming,
    [{ type: "approval_required", approvalId: "p1", ...call, principal: "scheduler" }],
    {
      calls: [
        {
          ...pending,
          verdict: "deny",
          unattendedAt: at(40),
          verb: undefined,
          target: undefined,
          scope: undefined,
        },
      ],
    },
  ],
  [
    "a warning is kept",
    streaming,
    [{ type: "warn", message: "Weepers." }],
    { warnings: [{ message: "Weepers.", at: at(40) }] },
  ],
  [
    "an error fails it and ends its calls",
    turn({ calls: [pending] }),
    [{ type: "error", code: "internal", message: "Broke." }],
    { status: "failed", calls: [{ ...pending, running: false }], failure: cut("Broke.") },
  ],
  [
    "a partial done nobody asked for fails it",
    streaming,
    [{ type: "done", partial: true }],
    { status: "failed", failure: cut(ENDED_EARLY) },
  ],
];

test.each(cases)("an event: %s", (_, before, events, after) => {
  expect(apply(before, events)).toEqual({ ...before, ...after });
});

test("a partial done after a Stop stops it", () => {
  expect(apply(streaming, [{ type: "done", partial: true }], true)).toMatchObject({
    status: "stopped",
    failure: cut("Stopped. Nothing after this point ran."),
  });
});

test.each(["thinking", "trace_step", "done"])("leaves the Turn as it was on %s", (type) => {
  expect(apply(streaming, [{ type, partial: false }])).toBe(streaming);
});

test("keeps what a Turn holds beyond what the log reads", () => {
  const held = { ...turn(), stop: "switch" };

  const next = applyEvent(held, { type: "delta", text: "We" }, { at: at(40), stopPressed: false });

  expect(next.stop).toBe("switch");
});
