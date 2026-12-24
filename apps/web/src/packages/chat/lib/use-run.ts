import type { SessionId } from "@june/contracts/ids";
import type { Attachment } from "@june/contracts/threads";
import { type QueryClient, skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import type { JuneClient } from "../../api/client.ts";
import { queryKeys, useJuneClient } from "../../api/react.ts";
import { markThreadBusy } from "../../threads/index.ts";
import { answerAsk } from "./answer-ask.ts";
import { isOpenAsk } from "./asks.ts";
import type { Decision } from "./live-calls.ts";
import { runTurn } from "./run-turn.ts";
import { isBusy, newTurn, type Turn } from "./turns.ts";

const NONE: readonly Turn[] = [];

type Change = (all: readonly Turn[]) => readonly Turn[];

/** Writes a thread's Turns, and says on its tab whether June is at work in it. */
function writeTurns(queryClient: QueryClient, threadId: SessionId, change: Change) {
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
  const write = (change: Change) => writeTurns(queryClient, threadId, change);
  write((all) => [...all.filter((other) => other.id !== turn.id), turn]);
  const run = runTurn({
    client,
    threadId,
    turn,
    update: (change) =>
      write((all) => all.map((other) => (other.id === turn.id ? change(other) : other))),
    // A first message names its thread, and any message moves it up the list.
    onAccepted: () => void queryClient.invalidateQueries({ queryKey: queryKeys.threads.all }),
  });
  void run.then(() =>
    queryClient.invalidateQueries({ queryKey: queryKeys.messages.pages(threadId) }),
  );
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
    /** An ask of this thread waits for the user. */
    asking: turns.some((turn) => turn.calls.some(isOpenAsk)),
    answer: (callId: string, decision: Decision) => {
      const asked = turns.find((turn) => turn.calls.some((call) => call.callId === callId));
      const approvalId = asked?.calls.find((call) => call.callId === callId)?.approvalId;
      if (!threadId || !asked || !approvalId) return;
      const update = (change: (turn: Turn) => Turn) =>
        writeTurns(queryClient, threadId, (all) =>
          all.map((turn) => (turn.id === asked.id ? change(turn) : turn)),
        );
      void answerAsk({ client, threadId, approvalId, decision, update }).then((taken) => {
        // An approved call may have forgotten something.
        if (taken) void queryClient.invalidateQueries({ queryKey: queryKeys.memory.all });
      });
    },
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
