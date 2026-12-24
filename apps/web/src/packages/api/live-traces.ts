import type { TraceId } from "@june/contracts/ids";
import type { StreamEvent } from "@june/contracts/stream";
import type { TraceStep } from "@june/contracts/traces";
import type { QueryClient } from "@tanstack/react-query";
import type { JuneClient } from "./client.ts";
import { queryKeys } from "./react.ts";

export type TraceStepEvent = Extract<StreamEvent, { type: "trace_step" }>;

/** The steps with `next` in place of the one that has its id, else after them all. */
const upsert = (steps: readonly TraceStep[], next: TraceStep): readonly TraceStep[] =>
  steps.some((step) => step.id === next.id)
    ? steps.map((step) => (step.id === next.id ? next : step))
    : [...steps, next];

/** By start, keeping the order of those that start together: a parent stays before its child. */
const byStart = (traceSteps: readonly TraceStep[]): readonly TraceStep[] =>
  traceSteps.toSorted((a, b) => a.startMs - b.startMs);

function writeTrace(queryClient: QueryClient, traceId: TraceId, steps: readonly TraceStep[]) {
  const queryKey = queryKeys.traces.detail(traceId);
  const known = queryClient.getQueryData(queryKey) !== undefined;
  queryClient.setQueryData<readonly TraceStep[]>(queryKey, (held = []) =>
    byStart(steps.reduce(upsert, held)),
  );
  // The first word of a trace: the lists read so far may not have it.
  if (!known) void queryClient.invalidateQueries({ queryKey: queryKeys.traces.lists() });
}

/** Puts streamed steps into the traces read here, so that a view of them fills in as they come. */
export function writeTraceSteps(queryClient: QueryClient, events: readonly TraceStepEvent[]): void {
  for (const [traceId, ofTrace] of Map.groupBy(events, (event) => event.traceId)) {
    writeTrace(
      queryClient,
      traceId,
      ofTrace.map((event) => event.step),
    );
  }
}

/**
 * Reads one trace for its query. A step streamed while the read was under way is newer than what
 * the read answers, so it stands.
 */
export async function readTraceSteps(
  queryClient: QueryClient,
  client: JuneClient,
  traceId: TraceId,
): Promise<readonly TraceStep[]> {
  const queryKey = queryKeys.traces.detail(traceId);
  const held = () => queryClient.getQueryData<readonly TraceStep[]>(queryKey) ?? [];
  const before = new Set(held());
  const read = await client.traces.get(traceId);
  const streamed = held().filter((traceStep) => !before.has(traceStep));
  return byStart(streamed.reduce(upsert, read));
}
