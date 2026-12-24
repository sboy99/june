import type { Message } from "@june/contracts/threads";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useJuneClient } from "../../api/react.ts";
import { useActiveThread } from "../../threads/index.ts";
import { oldestFirst, threadPages } from "./thread-pages.ts";

const NONE: readonly Message[] = [];

/** The open thread's messages, oldest first: the newest page, and the older ones asked for. */
export function useMessages() {
  const client = useJuneClient();
  const active = useActiveThread();
  const id = active.thread?.id;
  const query = useInfiniteQuery({ ...threadPages(client, id), select: oldestFirst });
  // With no thread the query never runs, so it says nothing about loading.
  const reading = id !== undefined && query.isPending;
  return {
    threadId: id,
    messages: query.data ?? NONE,
    loading: active.loading || reading,
    failed: active.failed || query.isLoadingError,
    retry: () => (active.failed ? active.retry() : void query.refetch()),
    older: {
      available: query.hasNextPage,
      loading: query.isFetchingNextPage,
      /** Any read under way, a re-read of the pages held included: none can start until it ends. */
      busy: query.isFetching,
      failed: query.isFetchNextPageError,
      load: () => void query.fetchNextPage({ cancelRefetch: false }),
    },
  };
}

export type OlderMessages = ReturnType<typeof useMessages>["older"];
