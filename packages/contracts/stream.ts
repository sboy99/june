import { z } from "zod";

import { askWordsShape } from "./approvals.ts";
import {
  approvalIdSchema,
  callIdSchema,
  sessionIdSchema,
  traceIdSchema,
  turnIdSchema,
} from "./ids.ts";
import { traceStepSchema } from "./traces.ts";

// The events of one Turn. `type` is the SSE event name and the other fields are its JSON data, so a
// client parses `{ type: frame.event, ...JSON.parse(frame.data) }`.

/**
 * The SSE `id` of a live Turn's event: it counts up from 1 within the Turn, so a client can resume
 * after the last one it saw (`Last-Event-ID`). Absent on a replay.
 */
const base = z.object({ id: z.number().int().nonnegative().optional() });

const count = z.number().int().nonnegative();

const call = {
  callId: callIdSchema,
  tool: z.string().min(1),
  /** Stored form: redacted and capped. */
  args: z.record(z.string(), z.unknown()),
};

const metaEventSchema = base.extend({
  type: z.literal("meta"),
  sessionId: sessionIdSchema,
  turnId: turnIdSchema,
  traceId: traceIdSchema,
  /** Names of the tools offered to the model; absent on a replay. */
  tools: z.array(z.string()).readonly().optional(),
});

/** A piece of the reply. */
const deltaEventSchema = base.extend({ type: z.literal("delta"), text: z.string() });

/** The model is reasoning. Carries no text. */
const thinkingEventSchema = base.extend({ type: z.literal("thinking") });

const toolCallEventSchema = base.extend({ type: z.literal("tool_call"), ...call });

const toolResultEventSchema = base.extend({
  type: z.literal("tool_result"),
  callId: callIdSchema,
  ok: z.boolean(),
  output: z.string(),
});

/** The ask: the Turn waits for `POST /approvals/:approvalId`. */
const approvalRequiredEventSchema = base.extend({
  type: z.literal("approval_required"),
  approvalId: approvalIdSchema,
  ...call,
  ...askWordsShape,
  /** Who the run is for. A `scheduler` run has no one to ask. The api does not send it yet. */
  principal: z.enum(["user", "scheduler"]).optional(),
});

/** A warning for the user. The api does not send it yet. */
const warnEventSchema = base.extend({ type: z.literal("warn"), message: z.string().min(1) });

const finishedEventSchema = base.extend({
  type: z.literal("done"),
  model: z.string(),
  usage: z.object({ inputTokens: count, outputTokens: count }),
  partial: z.literal(false),
  stopReason: z.enum(["end", "budget_steps", "budget_tokens", "budget_cost", "budget_time"]),
  steps: count,
});

/** Ends the replay of a stored Turn (a repeated `Idempotency-Key`). */
const replayedEventSchema = base.extend({
  type: z.literal("done"),
  replayed: z.literal(true),
  partial: z.boolean(),
});

/** Ends a Turn that was cancelled: what it had replied is stored, and nothing after it ran. */
const cancelledEventSchema = base.extend({
  type: z.literal("done"),
  partial: z.literal(true),
  stopReason: z.literal("cancelled"),
});

const errorEventSchema = base.extend({
  type: z.literal("error"),
  code: z.enum(["model_unavailable", "gate4_blocked", "tool_failed", "internal"]),
  /** Safe to show. */
  message: z.string(),
});

/**
 * A step of the Turn's trace, as it is at this moment. It replaces the one with the same id, if the
 * reader has it. They follow `meta`, and all are as stored before the Turn's last event.
 */
const traceStepEventSchema = base.extend({
  type: z.literal("trace_step"),
  traceId: traceIdSchema,
  step: traceStepSchema,
});

const liveEventSchema = z.discriminatedUnion("type", [
  metaEventSchema,
  deltaEventSchema,
  thinkingEventSchema,
  toolCallEventSchema,
  toolResultEventSchema,
  approvalRequiredEventSchema,
  warnEventSchema,
  traceStepEventSchema,
  finishedEventSchema,
  errorEventSchema,
]);

/**
 * Discriminated on `type`. The replayed and cancelled `done` sit beside the others because Zod allows
 * one member per `type` value in a discriminated union.
 */
export const streamEventSchema = z.union([
  liveEventSchema,
  replayedEventSchema,
  cancelledEventSchema,
]);
export type StreamEvent = z.infer<typeof streamEventSchema>;

/** The same union before parsing, with plain strings for ids: what a sender builds. */
export type StreamEventInput = z.input<typeof streamEventSchema>;
