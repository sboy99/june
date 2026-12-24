import { expect, test } from "bun:test";

import { type StreamEvent, streamEventSchema } from "@june/contracts/stream";

import { checkSchema } from "./fixtures.ts";

const call = { callId: "c-1", tool: "files.delete", args: { path: "depot-cache/*" } };
const usage = { inputTokens: 10, outputTokens: 3 };

/** One valid and one invalid fixture per member of the union, named as the api names the event. */
const EVENTS: Record<StreamEvent["type"], { valid: object; invalid: object }> = {
  meta: {
    valid: { sessionId: "s-1", turnId: "t-1", traceId: "tr-1", tools: ["files.read"] },
    invalid: { sessionId: "s-1", traceId: "tr-1" },
  },
  delta: { valid: { text: "on it" }, invalid: {} },
  thinking: { valid: {}, invalid: { id: -1 } },
  tool_call: { valid: call, invalid: { ...call, args: "all of it" } },
  tool_result: {
    valid: { callId: "c-1", ok: true, output: "3 removed" },
    invalid: { callId: "c-1", output: "3 removed" },
  },
  approval_required: { valid: { ...call, approvalId: "a-1" }, invalid: call },
  warn: { valid: { message: "Weepers near the depot" }, invalid: { message: "" } },
  trace_step: {
    valid: {
      traceId: "tr-1",
      step: {
        id: "s-1",
        name: "Plan",
        kind: "llm",
        startMs: 0,
        durationMs: 400,
        status: "running",
        rows: [],
      },
    },
    invalid: { traceId: "tr-1" },
  },
  done: {
    valid: { model: "m", usage, partial: false, stopReason: "budget_steps", steps: 8 },
    invalid: { model: "m", usage, partial: false, stopReason: "bored", steps: 8 },
  },
  error: {
    valid: { code: "gate4_blocked", message: "The reply was blocked by a safety check." },
    invalid: { code: "boom", message: "x" },
  },
};

for (const [type, { valid, invalid }] of Object.entries(EVENTS))
  checkSchema(type, streamEventSchema, { type, ...valid }, { type, ...invalid });

test("a replayed Turn ends with its own done shape", () => {
  const replayed = { type: "done", replayed: true, partial: true } as const;
  expect(streamEventSchema.parse(replayed)).toEqual(replayed);
});

test("an event carries the id a client resumes from", () => {
  expect(streamEventSchema.parse({ type: "delta", id: 7, text: "a" })).toHaveProperty("id", 7);
});

test("an unknown type is refused", () => {
  expect(streamEventSchema.safeParse({ type: "token", text: "a" }).success).toBe(false);
});

test("a cancelled done event parses, and only as a partial one", () => {
  const cancelled = { type: "done", id: 4, partial: true, stopReason: "cancelled" } as const;

  expect(streamEventSchema.parse(cancelled)).toEqual(cancelled);
  expect(streamEventSchema.safeParse({ ...cancelled, partial: false }).success).toBe(false);
});

test("an ask may say who it is for, a person or the scheduler", () => {
  const ask = { type: "approval_required", approvalId: "a-1", ...call } as const;

  expect(streamEventSchema.parse({ ...ask, principal: "scheduler" })).toHaveProperty(
    "principal",
    "scheduler",
  );
  expect(streamEventSchema.safeParse({ ...ask, principal: "nobody" }).success).toBe(false);
});
