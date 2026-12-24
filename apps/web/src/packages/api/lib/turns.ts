import type { SessionId } from "@june/contracts/ids";
import { type CancelTurnResponse, sendMessageRequestSchema } from "@june/contracts/threads";
import type { SendMessageInput, SendOptions, StreamOptions } from "../client.ts";
import { JuneError } from "../errors.ts";
import { type BeginDeps, createTurnStarter, replayOf } from "./begin-turn.ts";
import { createFaults, type FakeFaults } from "./faults.ts";
import { resumable } from "./resume.ts";
import { type Turn, unstartedTurn } from "./turn.ts";

export interface TurnsDeps extends Omit<BeginDeps, "wait" | "takeTurnError"> {
  readonly speed: number;
  readonly faults: FakeFaults;
}

interface Sent {
  readonly turn: Turn;
  readonly signal: AbortSignal | undefined;
}

/** The fake's running side: starting Turns and streaming them. */
export function createTurns({ speed, faults, ...deps }: TurnsDeps) {
  const { store, clock } = deps;
  const injected = createFaults(faults);
  /** Each thread's Turns, oldest first, with the signal of the request that sent each. */
  let sent: ReadonlyMap<SessionId, readonly Sent[]> = new Map();
  const sentOn = (threadId: SessionId) => sent.get(threadId) ?? [];
  let keyed: ReadonlyMap<string, Turn> = new Map();

  const wait = (ms: number) => clock.sleep(ms / speed);
  const begin = createTurnStarter({ ...deps, wait, takeTurnError: injected.takeTurnError });

  const start = (
    threadId: SessionId,
    { text, attachments, idempotencyKey }: SendMessageInput,
  ): Turn => {
    store.get(threadId);
    const request = sendMessageRequestSchema.safeParse({ content: text, attachments });
    if (!request.success) throw new JuneError("validation", "a message cannot be empty");
    const key = idempotencyKey && `${threadId}:${idempotencyKey}`;
    const earlier = key ? keyed.get(key) : undefined;
    if (earlier) return replayOf(earlier);
    const turn = begin(threadId, request.data.content);
    if (key) keyed = new Map([...keyed, [key, turn]]);
    return turn;
  };

  return {
    async send(threadId: SessionId, input: SendMessageInput, { signal }: SendOptions = {}) {
      // As over HTTP, where a request aborted before it leaves reaches no server.
      const turn = signal?.aborted ? unstartedTurn : start(threadId, input);
      sent = new Map([...sent, [threadId, [...sentOn(threadId), { turn, signal }]]]);
    },

    async cancel(threadId: SessionId): Promise<CancelTurnResponse> {
      store.get(threadId);
      const cancelled = sentOn(threadId).map(({ turn }) => turn.cancel());
      return { cancelled: cancelled.includes(true) };
    },

    async *attach(threadId: SessionId, { signal }: Pick<StreamOptions, "signal"> = {}) {
      store.get(threadId);
      const latest = sentOn(threadId).at(-1);
      if (!latest) throw new JuneError("not_found", "no Turn to stream");
      // Whoever sent it may leave: this reading is its own.
      yield* latest.turn.read(0, signal);
    },

    async *stream(threadId: SessionId, { lastEventId, signal }: StreamOptions = {}) {
      store.get(threadId);
      const latest = sentOn(threadId).at(-1);
      if (!latest) throw new JuneError("not_found", "no Turn to stream");
      // Dropping the request ends the reading, as leaving the response does over HTTP.
      const signals = [latest.signal, signal].filter((each) => each !== undefined);
      const left = AbortSignal.any(signals);
      yield* resumable((after) => injected.connection(latest.turn.read(after, left)), {
        lastEventId,
        signal: left,
        sleep: wait,
      });
    },
  };
}
