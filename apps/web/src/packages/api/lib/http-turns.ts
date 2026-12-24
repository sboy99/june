import type { SessionId } from "@june/contracts/ids";
import { type StreamEvent, streamEventSchema } from "@june/contracts/stream";
import type { SendMessageRequest } from "@june/contracts/threads";
import { JuneError } from "../errors.ts";
import { onAbort } from "./abort.ts";
import type { Http } from "./http.ts";
import { type SseFrame, sseFrames } from "./sse.ts";
import type { SendMessageInput, SendOptions, StreamOptions } from "./turn-options.ts";

function eventOf({ event, data }: SseFrame): StreamEvent {
  try {
    return streamEventSchema.parse({ type: event, ...JSON.parse(data) });
  } catch (cause) {
    throw new JuneError("server", "June sent an event that could not be read", { cause });
  }
}

const dropped = (cause?: unknown) =>
  new JuneError("network", "the connection to June dropped", { cause });

/** The events of one Turn's response. A body that stops before the Turn's last event was dropped. */
async function* turnEvents(response: Response): AsyncGenerator<StreamEvent> {
  // The replay of a Turn that stored no reply is its `meta` alone.
  let ended = response.headers.get("Idempotent-Replay") === "true";
  try {
    if (!response.body) throw dropped();
    for await (const frame of sseFrames(response.body)) {
      const event = eventOf(frame);
      ended ||= event.type === "done" || event.type === "error";
      yield event;
    }
  } catch (error) {
    throw error instanceof JuneError ? error : dropped(error);
  }
  if (!ended) throw dropped();
}

/**
 * A Turn's response, keeping what it has yielded so that it can be read again. `response` is absent
 * when the Turn was aborted before the server answered.
 */
function recordTurn(response: Response | undefined, controller: AbortController) {
  const source = response && turnEvents(response);
  let events: readonly StreamEvent[] = [];
  let ended = !source;
  let failure: unknown;
  let pending: Promise<void> | undefined;

  const step = async () => {
    try {
      const next = await source?.next();
      if (!next || next.done) ended = true;
      else events = [...events, next.value];
    } catch (error) {
      ended = true;
      // Aborting the request breaks its body, which is how an aborted Turn ends.
      if (!controller.signal.aborted) failure = error;
    }
    pending = undefined;
  };

  const advance = () => {
    pending ??= step();
    return pending;
  };

  /** Reads the response to its end, which frees its connection without aborting the Turn. */
  const drain = async () => {
    while (!ended) await advance();
  };

  async function* read(lastEventId?: number, signal?: AbortSignal): AsyncGenerator<StreamEvent> {
    for (let index = 0; !signal?.aborted; ) {
      const event = events[index];
      if (event) {
        index += 1;
        const seen = event.id !== undefined && event.id <= (lastEventId ?? -1);
        if (!seen) yield event;
        continue;
      }
      if (failure) throw failure;
      if (ended || controller.signal.aborted) return;
      await advance();
    }
  }

  return { read, drain, controller };
}

/**
 * The HTTP side of a Turn. The server streams it only as the response to the message, so `send`
 * keeps that response and `stream` reads it. Leaving the request aborts the Turn on the server.
 * A dropped response is not reconnected to: the server cannot resume one.
 */
export function createHttpTurns(http: Http) {
  let latest: ReadonlyMap<SessionId, ReturnType<typeof recordTurn>> = new Map();

  return {
    async send(threadId: SessionId, input: SendMessageInput, options: SendOptions = {}) {
      const controller = new AbortController();
      onAbort(options.signal, () => controller.abort());
      const headers = new Headers({ "Content-Type": "application/json" });
      if (input.idempotencyKey) headers.set("Idempotency-Key", input.idempotencyKey);
      const { text, attachments } = input;
      const body: SendMessageRequest = {
        content: text,
        ...(attachments?.length ? { attachments: [...attachments] } : {}),
      };
      let response: Response | undefined;
      try {
        response = await http.request(`/sessions/${encodeURIComponent(threadId)}/messages`, {
          method: "POST",
          headers,
          body: JSON.stringify(body),
          signal: controller.signal,
        });
      } catch (error) {
        if (!controller.signal.aborted) throw error;
      }
      // Nobody may come back for the superseded response, and `drain` never rejects.
      void latest.get(threadId)?.drain();
      latest = new Map([...latest, [threadId, recordTurn(response, controller)]]);
    },

    async *stream(threadId: SessionId, { lastEventId, signal }: StreamOptions = {}) {
      const turn = latest.get(threadId);
      if (!turn) throw new JuneError("not_found", "no Turn to stream");
      onAbort(signal, () => turn.controller.abort());
      yield* turn.read(lastEventId, signal);
    },
  };
}
