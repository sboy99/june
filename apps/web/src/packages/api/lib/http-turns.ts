import type { SessionId } from "@june/contracts/ids";
import { type StreamEvent, streamEventSchema } from "@june/contracts/stream";
import type { SendMessageRequest } from "@june/contracts/threads";
import { JuneError } from "../errors.ts";
import { onAbort, sleepUnlessAborted } from "./abort.ts";
import type { Http } from "./http.ts";
import { resumable } from "./resume.ts";
import { type SseFrame, sseFrames } from "./sse.ts";
import type { SendMessageInput, SendOptions, StreamOptions } from "./turn-options.ts";

/** The wait before a message whose response was lost is sent again. */
const RESEND_AFTER_MS = 250;

function eventOf({ event, data, id }: SseFrame): StreamEvent {
  try {
    const numbered = id === undefined ? {} : { id };
    return streamEventSchema.parse({ type: event, ...JSON.parse(data), ...numbered });
  } catch (cause) {
    throw new JuneError("server", "June sent an event that could not be read", { cause });
  }
}

const dropped = (cause?: unknown) =>
  new JuneError("network", "the connection to June dropped", { cause });

/** The events of one Turn's response. A body that stops before the Turn's last event was dropped. */
async function* turnEvents(response: Response): AsyncGenerator<StreamEvent> {
  // The replay of a Turn that stored no reply is its `meta` alone.
  const ended = response.headers.get("Idempotent-Replay") === "true";
  try {
    if (!response.body) throw dropped();
    for await (const frame of sseFrames(response.body)) {
      const event = eventOf(frame);
      yield event;
      // Nothing follows a Turn's last event, so what becomes of the connection after it is no drop.
      if (event.type === "done" || event.type === "error") return;
    }
  } catch (error) {
    throw error instanceof JuneError ? error : dropped(error);
  }
  if (!ended) throw dropped();
}

const sessionPath = (threadId: SessionId) => `/sessions/${encodeURIComponent(threadId)}`;

const isNetwork = (error: unknown) => error instanceof JuneError && error.kind === "network";

interface LogQuery {
  readonly turnId?: string | undefined;
  /** The message's Idempotency key, which names its Turn before its id is known. */
  readonly key?: string | undefined;
  readonly after?: number | undefined;
  readonly signal: AbortSignal;
}

/** The Turn June holds a log of: `turnId`, else the one sent under `key`, else the latest. */
function openStream(http: Http, threadId: SessionId, { turnId, key, after, signal }: LogQuery) {
  const query = turnId === undefined ? "" : `?${new URLSearchParams({ turnId })}`;
  const headers = new Headers(after === undefined ? {} : { "Last-Event-ID": String(after) });
  if (turnId === undefined && key) headers.set("Idempotency-Key", key);
  return http.request(`${sessionPath(threadId)}/stream${query}`, { headers, signal });
}

interface Posting {
  readonly http: Http;
  readonly threadId: SessionId;
  readonly input: SendMessageInput;
  readonly signal: AbortSignal;
}

/**
 * The response that streams a message's Turn. With an Idempotency key, a message whose response was
 * lost is sent once more, and one June says is still running is joined where it runs.
 */
async function postMessage({ http, threadId, input, signal }: Posting): Promise<Response> {
  const { text, attachments, idempotencyKey } = input;
  const headers = new Headers({ "Content-Type": "application/json" });
  if (idempotencyKey) headers.set("Idempotency-Key", idempotencyKey);
  const body: SendMessageRequest = {
    content: text,
    ...(attachments?.length ? { attachments: [...attachments] } : {}),
  };
  const post = () =>
    http.request(`${sessionPath(threadId)}/messages`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal,
    });
  try {
    try {
      return await post();
    } catch (error) {
      if (!idempotencyKey || !isNetwork(error)) throw error;
      await sleepUnlessAborted(RESEND_AFTER_MS, signal);
      return await post();
    }
  } catch (error) {
    const running = error instanceof JuneError && error.status === 409;
    if (!running || !idempotencyKey) throw error;
    return openStream(http, threadId, { key: idempotencyKey, signal });
  }
}

interface Answered {
  readonly http: Http;
  readonly threadId: SessionId;
  readonly key: string | undefined;
  /** Absent for a Turn this page did not send: its log is asked for. */
  readonly response?: Response;
  readonly signal: AbortSignal;
}

/** The events of a Turn from its response, reconnecting to its log when the connection drops. */
function turnSource({ http, threadId, key, response, signal }: Answered) {
  let unread: Response | undefined = response;
  let turnId: string | undefined;

  async function* connect(after: number | undefined) {
    const next = unread ?? (await openStream(http, threadId, { turnId, key, after, signal }));
    unread = undefined;
    for await (const event of turnEvents(next)) {
      if (event.type === "meta") turnId = event.turnId;
      yield event;
    }
  }

  return resumable(connect, {
    lastEventId: undefined,
    signal,
    sleep: (ms) => sleepUnlessAborted(ms, signal),
    // The latest Turn of a thread can be asked for again by nothing but the thread.
    rejoinable: Boolean(key) || !response,
  });
}

/**
 * A Turn's events, keeping what has been yielded so that they can be read again. `source` is absent
 * when the Turn was aborted before the server answered.
 */
function recordTurn(source: AsyncGenerator<StreamEvent> | undefined, controller: AbortController) {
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
 * The HTTP side of a Turn. `send` keeps the response that streams it and `stream` reads that,
 * resuming from June's log after a drop. Aborting a signal only stops the reading: June cancels a
 * Turn nobody has read for a while, and `cancel` stops it at once.
 */
export function createHttpTurns(http: Http) {
  let latest: ReadonlyMap<SessionId, ReturnType<typeof recordTurn>> = new Map();

  return {
    async send(threadId: SessionId, input: SendMessageInput, options: SendOptions = {}) {
      const controller = new AbortController();
      const { signal } = controller;
      onAbort(options.signal, () => controller.abort());
      let response: Response | undefined;
      try {
        response = await postMessage({ http, threadId, input, signal });
      } catch (error) {
        if (!signal.aborted) throw error;
      }
      // Nobody may come back for the superseded response, and `drain` never rejects.
      void latest.get(threadId)?.drain();
      const key = input.idempotencyKey;
      const source = response && turnSource({ http, threadId, key, response, signal });
      latest = new Map([...latest, [threadId, recordTurn(source, controller)]]);
    },

    async *stream(threadId: SessionId, { lastEventId, signal }: StreamOptions = {}) {
      const turn = latest.get(threadId);
      if (!turn) throw new JuneError("not_found", "no Turn to stream");
      onAbort(signal, () => turn.controller.abort());
      yield* turn.read(lastEventId, signal);
    },

    async *attach(threadId: SessionId, { signal }: Pick<StreamOptions, "signal"> = {}) {
      const controller = new AbortController();
      onAbort(signal, () => controller.abort());
      const source = turnSource({ http, threadId, key: undefined, signal: controller.signal });
      try {
        yield* source;
      } catch (error) {
        if (!controller.signal.aborted) throw error;
      }
    },
  };
}
