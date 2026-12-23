import { z } from "zod";

import { traceStepIdSchema } from "./ids.ts";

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
