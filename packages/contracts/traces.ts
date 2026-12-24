import { z } from "zod";

import { callIdSchema, sessionIdSchema, traceIdSchema, traceStepIdSchema } from "./ids.ts";

const millis = z.number().nonnegative();

/** One step of a traced Turn or Run. No route sends it yet. */
export const traceStepSchema = z.object({
  id: traceStepIdSchema,
  /** The OTel span's name. */
  name: z.string().min(1),
  kind: z.enum(["input", "context", "llm", "tool", "state", "reply", "job"]),
  /** From the start of the trace. */
  startMs: millis,
  durationMs: millis,
  status: z.enum(["pending", "running", "ok", "fail", "denied"]),
  /** The tool call a `tool` step ran: what a tool row in chat picks the step by. */
  callId: callIdSchema.optional(),
  /**
   * What the inspector shows. A key is one of "model", "tokens in", "tokens out", "latency",
   * "stop reason", "gate 1" to "gate 4" where it fits; a step may add its own.
   */
  rows: z.array(z.object({ key: z.string(), value: z.string() })),
  code: z.string().optional(),
});
export type TraceStep = z.infer<typeof traceStepSchema>;

export const traceSchema = z.array(traceStepSchema);

/** A traced Turn or Run as a list shows it. No route sends it yet. */
export const tracedRunSchema = z.object({
  id: traceIdSchema,
  sessionId: sessionIdSchema,
  prompt: z.string(),
  startedAt: z.iso.datetime(),
});
export type TracedRun = z.infer<typeof tracedRunSchema>;

/** Newest first. */
export const tracedRunListSchema = z.array(tracedRunSchema);
