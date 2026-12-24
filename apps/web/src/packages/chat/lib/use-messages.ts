import { MAX_PAGE_SIZE, type Message } from "@june/contracts/threads";
import { skipToken, useQuery } from "@tanstack/react-query";
import { queryKeys, useJuneClient } from "../../api/react.ts";
import { useActiveThread } from "../../threads/index.ts";

const NONE: readonly Message[] = [];

/** The newest page of the open thread's messages, oldest first. */
export function useMessages() {
  const client = useJuneClient();
  const active = useActiveThread();
  const id = active.thread?.id;
  const page = { limit: MAX_PAGE_SIZE };
  const query = useQuery({
    queryKey: id ? queryKeys.messages.list(id, page) : queryKeys.messages.all,
    queryFn: id ? () => client.messages.list(id, page) : skipToken,
  });
  // With no thread the query never runs, so it says nothing about loading.
  const reading = id !== undefined && query.isPending;
  return {
    messages: query.data?.items.toReversed() ?? NONE,
    loading: active.loading || reading,
    failed: active.failed || query.isLoadingError,
    retry: () => (active.failed ? active.retry() : void query.refetch()),
  };
}
