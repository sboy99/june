import type { SessionId } from "@june/contracts/ids";
import type { Attachment } from "@june/contracts/threads";
import { type QueryClient, skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import type { JuneClient } from "../../api/client.ts";
import { queryKeys, useJuneClient } from "../../api/react.ts";
import { markThreadBusy } from "../../threads/index.ts";
import { runTurn } from "./run-turn.ts";
import { createTraceFeed } from "./trace-feed.ts";
import { isBusy, newTurn, type Turn } from "./turns.ts";

const NONE: readonly Turn[] = [];

type TurnsChange = (all: readonly Turn[]) => readonly Turn[];

/** Writes a thread's Turns, and says on its tab whether June is at work in it. */
function writeTurns(queryClient: QueryClient, threadId: SessionId, change: TurnsChange) {
  const written = queryClient.setQueryData<readonly Turn[]>(
    queryKeys.messages.sent(threadId),
    (all = NONE) => change(all),
  );
  markThreadBusy(threadId, written?.some(isBusy) ?? false);
}

type Run = {
  readonly client: JuneClient;
  readonly queryClient: QueryClient;
  readonly threadId: SessionId;
};

/** Adds a Turn to its thread and runs it there. */
function start({ client, queryClient, threadId }: Run, turn: Turn) {
  const write = (change: TurnsChange) => writeTurns(queryClient, threadId, change);
  write((all) => [...all.filter((other) => other.id !== turn.id), turn]);
  const traces = createTraceFeed(queryClient);
  const run = runTurn({
    client,
    threadId,
    turn,
    update: (change) =>
      write((all) => all.map((other) => (other.id === turn.id ? change(other) : other))),
    onEvent: traces.add,
    // A first message names its thread, and any message moves it up the list.
    onAccepted: () => void queryClient.invalidateQueries({ queryKey: queryKeys.threads.all }),
  });
  void run.then(async () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.messages.pages(threadId) });
    // The stream does not say which steps an ended Turn never reached.
    await traces.written();
    void queryClient.invalidateQueries({ queryKey: queryKeys.traces.all });
  });
}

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

  return {
    turns,
    busy: turns.some(isBusy),
    stop: () => {
      for (const turn of turns.filter(isBusy)) turn.stop.press();
    },
    send: (text: string, attachments?: readonly Attachment[]) => {
      if (!threadId) return;
      start({ client, queryClient, threadId }, newTurn(text, attachments));
    },
    retry: (turnId: string) => {
      const turn = turns.find(({ id }) => id === turnId);
      // One message at a time: another may be on its way since this one failed.
      if (!threadId || !turn || turns.some(isBusy)) return;
      // June answered an answered key with the same failure, so only an unsent one is reused.
      const key = turn.failure?.unsent ? turn.id : undefined;
      const again = newTurn(turn.text, turn.attachments, key);
      writeTurns(queryClient, threadId, (all) => all.filter((other) => other.id !== turnId));
      start({ client, queryClient, threadId }, again);
    },
  };
}
