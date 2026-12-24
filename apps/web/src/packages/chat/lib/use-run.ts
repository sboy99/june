import type { SessionId } from "@june/contracts/ids";
import type { Attachment } from "@june/contracts/threads";
import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import { queryKeys, useJuneClient } from "../../api/react.ts";
import { markThreadBusy } from "../../threads/index.ts";
import { runTurn } from "./run-turn.ts";
import { isBusy, newTurn, type Turn } from "./turns.ts";

const NONE: readonly Turn[] = [];

/**
 * The thread's Turns sent from this page. They live in the query cache, so a run goes on while
 * another thread or view is open.
 */
export function useRun(threadId: SessionId | undefined) {
  const client = useJuneClient();
  const queryClient = useQueryClient();
  const { data: turns = NONE } = useQuery<readonly Turn[]>({
    queryKey: queryKeys.messages.sent(threadId),
    queryFn: skipToken,
    gcTime: Number.POSITIVE_INFINITY,
  });

  const start = (id: SessionId, turn: Turn) => {
    const write = (change: (all: readonly Turn[]) => readonly Turn[]) => {
      const written = queryClient.setQueryData<readonly Turn[]>(
        queryKeys.messages.sent(id),
        (all = NONE) => change(all),
      );
      markThreadBusy(id, written?.some(isBusy) ?? false);
    };
    write((all) => [...all.filter((other) => other.id !== turn.id), turn]);
    const run = runTurn({
      client,
      threadId: id,
      turn,
      update: (change) =>
        write((all) => all.map((other) => (other.id === turn.id ? change(other) : other))),
      // A first message names its thread, and any message moves it up the list.
      onAccepted: () => void queryClient.invalidateQueries({ queryKey: queryKeys.threads.all }),
    });
    void run.then(() => queryClient.invalidateQueries({ queryKey: queryKeys.messages.pages(id) }));
  };

  return {
    turns,
    busy: turns.some(isBusy),
    stop: () => {
      for (const turn of turns.filter(isBusy)) turn.stop.press();
    },
    send: (text: string, attachments?: readonly Attachment[]) => {
      if (threadId) start(threadId, newTurn(text, attachments));
    },
    retry: (turnId: string) => {
      const turn = turns.find(({ id }) => id === turnId);
      // One message at a time: another may be on its way since this one failed.
      if (!threadId || !turn || turns.some(isBusy)) return;
      // June answered an answered key with the same failure, so only an unsent one is reused.
      const key = turn.failure?.unsent ? turn.id : undefined;
      const again = newTurn(turn.text, turn.attachments, key);
      queryClient.setQueryData<readonly Turn[]>(queryKeys.messages.sent(threadId), (all = NONE) =>
        all.filter((other) => other.id !== turnId),
      );
      start(threadId, again);
    },
  };
}
