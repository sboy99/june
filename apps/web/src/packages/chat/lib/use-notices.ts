import type { SessionId } from "@june/contracts/ids";
import type { MessagePage } from "@june/contracts/threads";
import { type InfiniteData, InfiniteQueryObserver, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { queryKeys, useJuneClient } from "../../api/react.ts";
import { oldestFirst, threadPages } from "./thread-pages.ts";
import { isBusy, type Turn, withTurns } from "./turns.ts";

export type NoticeKind = "warn" | "error";

export type Notice = {
  readonly kind: NoticeKind;
  readonly threadId: SessionId;
  readonly rowKey: string;
  readonly at: string;
};

/**
 * The warning and error rows the logs of these threads hold, and whether June is at work in any.
 * Each thread's newest page is read for it; older ones count once the log has asked for them.
 */
export function useNotices(threadIds: readonly SessionId[]) {
  const client = useJuneClient();
  const queryClient = useQueryClient();
  // A string, so that the ids of a list read afresh do not start every read again.
  const ids = threadIds.join("\n");

  useEffect(() => {
    const watched = ids ? (ids.split("\n") as SessionId[]) : [];
    const stops = watched.map((id) =>
      new InfiniteQueryObserver(queryClient, threadPages(client, id)).subscribe(() => {}),
    );
    return () => {
      for (const stop of stops) stop();
    };
  }, [client, queryClient, ids]);

  const subscribe = useCallback(
    (changed: () => void) => queryClient.getQueryCache().subscribe(changed),
    [queryClient],
  );
  // A string too: the same rows are the same snapshot, so a streamed word renders nothing.
  const [read] = useState(createReader);
  const snapshot = useSyncExternalStore(subscribe, () =>
    JSON.stringify(
      threadIds.map((id) =>
        read(
          id,
          queryClient.getQueryData(queryKeys.messages.pages(id)),
          queryClient.getQueryData(queryKeys.messages.sent(id)),
        ),
      ),
    ),
  );
  const threads = JSON.parse(snapshot) as readonly ThreadNotices[];
  return {
    notices: threads.flatMap(({ notices }) => notices),
    busy: threads.some(({ busy }) => busy),
  };
}

type ThreadNotices = { readonly busy: boolean; readonly notices: readonly Notice[] };
type Pages = InfiniteData<MessagePage> | undefined;
type Turns = readonly Turn[] | undefined;

function noticesOf(threadId: SessionId, pages: Pages, turns: Turns = []): ThreadNotices {
  const shown = withTurns(pages ? oldestFirst(pages) : [], turns);
  const notices = shown.flatMap(({ kind, id, rowKey = id, createdAt }) =>
    kind === "warn" || kind === "error" ? [{ kind, threadId, rowKey, at: createdAt }] : [],
  );
  return { busy: turns.some(isBusy), notices };
}

/** `noticesOf`, worked out again only for a thread whose messages have changed. */
function createReader() {
  const last = new Map<SessionId, { pages: Pages; turns: Turns; result: ThreadNotices }>();
  return (threadId: SessionId, pages: Pages, turns: Turns) => {
    const seen = last.get(threadId);
    if (seen && seen.pages === pages && seen.turns === turns) return seen.result;
    const result = noticesOf(threadId, pages, turns);
    last.set(threadId, { pages, turns, result });
    return result;
  };
}
