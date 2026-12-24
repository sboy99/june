import type { SessionId } from "@june/contracts/ids";
import { sendMessageRequestSchema } from "@june/contracts/threads";
import type { SendMessageInput, SendOptions, StreamOptions } from "../client.ts";
import { JuneError } from "../errors.ts";
import { onAbort } from "./abort.ts";
import { type BeginDeps, createTurnStarter, replayOf } from "./begin-turn.ts";
import { createFaults, type FakeFaults } from "./faults.ts";
import { resumable } from "./resume.ts";
import { type Turn, unstartedTurn } from "./turn.ts";

export interface TurnsDeps extends Omit<BeginDeps, "wait" | "takeTurnError"> {
  readonly speed: number;
  readonly faults: FakeFaults;
}

/** The fake's running side: starting Turns and streaming them. */
export function createTurns({ speed, faults, ...deps }: TurnsDeps) {
  const { store, clock } = deps;
  const injected = createFaults(faults);
  let latest: ReadonlyMap<SessionId, Turn> = new Map();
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
      latest = new Map([...latest, [threadId, turn]]);
      onAbort(signal, turn.abort);
    },

    async *stream(threadId: SessionId, { lastEventId, signal }: StreamOptions = {}) {
      store.get(threadId);
      const turn = latest.get(threadId);
      if (!turn) throw new JuneError("not_found", "no Turn to stream");
      onAbort(signal, turn.abort);
      yield* resumable((after) => injected.connection(turn.read(after, signal)), {
        lastEventId,
        signal,
        sleep: wait,
      });
    },
  };
}
