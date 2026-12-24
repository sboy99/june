import type { ITraceReader, ITraceWatcher } from "@june/core";

import { type Step, toSteps } from "./steps.ts";

export interface StepsSource {
  readonly traces: ITraceReader;
  readonly tracer: Pick<ITraceWatcher, "openSpans">;
  /** The single configured user (`JUNE_USER_ID`). */
  readonly userId: string;
}

/** A trace's steps as they stand now, ended and open. Null for an unknown trace and another user's. */
export async function readSteps(
  { traces, tracer, userId }: StepsSource,
  traceId: string,
): Promise<readonly Step[] | null> {
  // Before the store is read: a span that ends meanwhile is then in both, not in neither.
  const open = tracer.openSpans(traceId);
  const trace = await traces.getTrace(userId, traceId);
  return trace ? toSteps(trace, open) : null;
}
