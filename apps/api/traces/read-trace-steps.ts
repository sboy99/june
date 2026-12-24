import type { ITraceReader, ITraceWatcher } from "@june/core";

import { toTraceSteps, type TraceStep } from "./trace-steps.ts";

export interface TraceStepsSource {
  readonly traces: ITraceReader;
  readonly tracer: Pick<ITraceWatcher, "openSpans">;
  /** The single configured user (`JUNE_USER_ID`). */
  readonly userId: string;
}

/** A trace's steps as they stand now, ended and open. Null for an unknown trace and another user's. */
export async function readTraceSteps(
  { traces, tracer, userId }: TraceStepsSource,
  traceId: string,
): Promise<readonly TraceStep[] | null> {
  // Before the store is read: a span that ends meanwhile is then in both, not in neither.
  const open = tracer.openSpans(traceId);
  const trace = await traces.getTrace(userId, traceId);
  return trace ? toTraceSteps(trace, open) : null;
}
