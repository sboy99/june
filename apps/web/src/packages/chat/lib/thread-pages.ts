import type { SessionId } from "@june/contracts/ids";
import { MAX_PAGE_SIZE, type Message, type MessagePage } from "@june/contracts/threads";
import { type InfiniteData, infiniteQueryOptions, skipToken } from "@tanstack/react-query";
import type { JuneClient, PageQuery } from "../../api/client.ts";
import { queryKeys } from "../../api/react.ts";

/** Pages come newest first, each newest first; a log reads the other way. */
export const oldestFirst = ({
  pages,
}: InfiniteData<{ readonly items: readonly Message[] }>): readonly Message[] =>
  pages.toReversed().flatMap((page) => page.items.toReversed());

/**
 * A thread's stored messages, read a page at a time. The log and the status counts share it, so
 * that a thread is held once.
 */
export const threadPages = (client: JuneClient, threadId: SessionId | undefined) =>
  infiniteQueryOptions({
    queryKey: threadId ? queryKeys.messages.pages(threadId) : queryKeys.messages.all,
    queryFn: threadId
      ? ({ pageParam }: { readonly pageParam: string }): Promise<MessagePage> => {
          const page: PageQuery = { limit: MAX_PAGE_SIZE };
          return client.messages.list(threadId, pageParam ? { ...page, cursor: pageParam } : page);
        }
      : skipToken,
    initialPageParam: "",
    getNextPageParam: (last) => last.nextCursor,
    // A thread left deep in its history comes back to the same place.
    gcTime: Number.POSITIVE_INFINITY,
  });
