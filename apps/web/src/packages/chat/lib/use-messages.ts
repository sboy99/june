import { MAX_PAGE_SIZE, type Message } from "@june/contracts/threads";
import { type InfiniteData, skipToken, useInfiniteQuery } from "@tanstack/react-query";
import type { PageQuery } from "../../api/client.ts";
import { queryKeys, useJuneClient } from "../../api/react.ts";
import { useActiveThread } from "../../threads/index.ts";

const NONE: readonly Message[] = [];

/** Pages come newest first, each newest first; a log reads the other way. */
const oldestFirst = ({ pages }: InfiniteData<{ readonly items: readonly Message[] }>) =>
  pages.toReversed().flatMap((page) => page.items.toReversed());

/** The open thread's messages, oldest first: the newest page, and the older ones asked for. */
export function useMessages() {
  const client = useJuneClient();
  const active = useActiveThread();
  const id = active.thread?.id;
  const query = useInfiniteQuery({
    queryKey: id ? queryKeys.messages.pages(id) : queryKeys.messages.all,
    queryFn: id
      ? ({ pageParam }) => {
          const page: PageQuery = { limit: MAX_PAGE_SIZE };
          return client.messages.list(id, pageParam ? { ...page, cursor: pageParam } : page);
        }
      : skipToken,
    initialPageParam: "",
    getNextPageParam: (last) => last.nextCursor,
    select: oldestFirst,
    // A thread left deep in its history comes back to the same place.
    gcTime: Number.POSITIVE_INFINITY,
  });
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
