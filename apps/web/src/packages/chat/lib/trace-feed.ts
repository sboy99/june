import type { StreamEvent } from "@june/contracts/stream";
import type { QueryClient } from "@tanstack/react-query";
import { type TraceStepEvent, writeTraceSteps } from "../../api/live-traces.ts";
import { createFrameBatch } from "./frame-batch.ts";

/**
 * Passes a Turn's trace steps on to the traces read here, at most once a frame. Chat reads the
 * stream, and goes on reading it while Visualize is the view.
 */
export function createTraceFeed(queryClient: QueryClient) {
  const batch = createFrameBatch<readonly TraceStepEvent[]>((change) =>
    writeTraceSteps(queryClient, change([])),
  );
  return {
    add: (event: StreamEvent) => {
      if (event.type === "trace_step") batch.add((events) => [...events, event]);
    },
    /** Resolves once everything added so far has been written. */
    written: () => batch.applied(),
  };
}
