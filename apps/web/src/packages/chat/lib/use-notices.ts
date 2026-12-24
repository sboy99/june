import type { Approval } from "@june/contracts/approvals";
import type { SessionId } from "@june/contracts/ids";
import type { AlertKind, MessagePage } from "@june/contracts/threads";
import { type InfiniteData, InfiniteQueryObserver, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { queryKeys, useJuneClient } from "../../api/react.ts";
import type { GivenAnswers } from "./asks-view.ts";
import { shownLog } from "./thread-log.ts";
import { oldestFirst, threadPages } from "./thread-pages.ts";
import { isBusy, type Turn } from "./turns.ts";
import { asksKey } from "./use-asks.ts";

export type Notice = {
  readonly kind: AlertKind;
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
        read(id, {
          pages: queryClient.getQueryData(queryKeys.messages.pages(id)),
          turns: queryClient.getQueryData(queryKeys.messages.sent(id)),
          approvals: queryClient.getQueryData(asksKey(id)),
          answers: queryClient.getQueryData(queryKeys.approvals.answers(id)),
        }),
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

/** What the query cache holds of a thread's log. */
type Held = {
  readonly pages: Pages;
  readonly turns: readonly Turn[] | undefined;
  readonly approvals: readonly Approval[] | undefined;
  readonly answers: GivenAnswers | undefined;
};

function noticesOf(threadId: SessionId, held: Held): ThreadNotices {
  const { pages, turns = [], approvals, answers } = held;
  const messages = pages ? oldestFirst(pages) : [];
  const shown = shownLog({ messages, turns, approvals, answers });
  const notices = shown.flatMap(({ kind, id, rowKey = id, createdAt }) =>
    kind === "warn" || kind === "error" ? [{ kind, threadId, rowKey, at: createdAt }] : [],
  );
  return { busy: turns.some(isBusy), notices };
}

/** `noticesOf`, worked out again only for a thread whose log has changed. */
function createReader() {
  const last = new Map<SessionId, { held: Held; result: ThreadNotices }>();
  return (threadId: SessionId, held: Held) => {
    const seen = last.get(threadId);
    const same = (key: keyof Held) => seen?.held[key] === held[key];
    if (seen && same("pages") && same("turns") && same("approvals") && same("answers")) {
      return seen.result;
    }
    const result = noticesOf(threadId, held);
    last.set(threadId, { held, result });
    return result;
  };
}
