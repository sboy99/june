import type { Approval } from "@june/contracts/approvals";
import type { SessionId } from "@june/contracts/ids";
import { type QueryClient, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import type { JuneClient } from "../../api/client.ts";
import { JuneError } from "../../api/errors.ts";
import { queryKeys, useJuneClient } from "../../api/react.ts";
import { createTraceFeed } from "./trace-feed.ts";
import { isBusy, type Turn } from "./turns.ts";

const PENDING = { status: "pending" } as const;

/**
 * Reads a Turn to its end. Only its trace steps are passed on: the log is read again once it has
 * ended.
 */
async function drain(client: JuneClient, queryClient: QueryClient, threadId: SessionId) {
  const traces = createTraceFeed(queryClient);
  for await (const event of client.attach(threadId)) traces.add(event);
  await traces.written();
  return null;
}

async function readOn(client: JuneClient, queryClient: QueryClient, threadId: SessionId) {
  try {
    // A query, so that a Turn is read once however often its ask is listed.
    await queryClient.fetchQuery({
      queryKey: queryKeys.messages.attached(threadId),
      queryFn: () => drain(client, queryClient, threadId),
      staleTime: 0,
      retry: false,
    });
  } catch (error) {
    // June holds no Turn for an ask whose Turn has just ended.
    if (error instanceof JuneError && error.kind === "not_found") return;
    console.error("Could not read on a Turn", error);
    return;
  }
  // Not the asks: listing them again from here would attach again, for ever if one stayed open.
  void queryClient.invalidateQueries({ queryKey: queryKeys.messages.pages(threadId) });
  void queryClient.invalidateQueries({ queryKey: queryKeys.threads.all });
  void queryClient.invalidateQueries({ queryKey: queryKeys.traces.all });
}

/**
 * Reads on the Turn of every thread with an open ask that this page is not already streaming, as
 * after a reload. June cancels a Turn nobody reads, and denies what it was asking.
 */
export function useReattach(): void {
  const client = useJuneClient();
  const queryClient = useQueryClient();
  const { data: pending, dataUpdatedAt } = useQuery<Approval[]>({
    queryKey: queryKeys.approvals.list(PENDING),
    queryFn: () => client.approvals.list(PENDING),
  });

  // Each fresh list, so that a reading that failed is tried again.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `dataUpdatedAt` marks a fresh list.
  useEffect(() => {
    for (const threadId of new Set(pending?.map(({ sessionId }) => sessionId))) {
      const sent = queryClient.getQueryData<readonly Turn[]>(queryKeys.messages.sent(threadId));
      if (!sent?.some(isBusy)) void readOn(client, queryClient, threadId);
    }
  }, [client, queryClient, pending, dataUpdatedAt]);
}
