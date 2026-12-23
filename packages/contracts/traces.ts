import { z } from "zod";

import { sessionIdSchema, traceIdSchema, traceStepIdSchema } from "./ids.ts";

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
  status: z.enum(["running", "ok", "fail", "denied"]),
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
