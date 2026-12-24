import type { SessionId, TraceId } from "@june/contracts/ids";
import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import { readTraceSteps } from "../../api/live-traces.ts";
import { queryKeys, useJuneClient } from "../../api/react.ts";

/** The traced runs of a thread, newest first. Waits until there is a thread. */
export function useRuns(sessionId: SessionId | undefined) {
  const client = useJuneClient();
  const query = sessionId ? { sessionId } : {};
  return useQuery({
    queryKey: queryKeys.traces.list(query),
    queryFn: sessionId ? () => client.traces.list(query) : skipToken,
  });
}

/** The steps of one run. */
export function useTraceSteps(traceId: TraceId) {
  const client = useJuneClient();
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: queryKeys.traces.detail(traceId),
    queryFn: () => readTraceSteps(queryClient, client, traceId),
  });
}
