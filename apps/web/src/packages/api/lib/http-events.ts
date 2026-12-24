import { type LiveEvent, liveEventSchema } from "@june/contracts/events";
import { JuneError, type JuneErrorKind } from "../errors.ts";
import { onAbort, sleepUnlessAborted } from "./abort.ts";
import type { Http } from "./http.ts";
import { sseFrames } from "./sse.ts";

/**
 * The wait before each reconnect in a row, the last one from then on. News, or a connection that
 * held, starts it again; `ready` alone does not, since a stream can say it and fail at once.
 */
const BACKOFF_MS = [250, 1000, 4000, 8000] as const;
const LONGEST_BACKOFF_MS = 8000;
/** A connection that lasted this long was working: June's heartbeat interval. */
const HELD_MS = 5_000;
/** June sends a heartbeat every 5 seconds, so a stream silent for longer than this is dead. */
const SILENCE_MS = 15_000;
/** What a reconnect can mend. Any other refusal is thrown. */
const RETRIED: ReadonlySet<JuneErrorKind> = new Set(["network", "server"]);

/** The frame's event, or undefined for one this build does not know, which a newer June may send. */
function eventOf(data: string): LiveEvent | undefined {
  try {
    return liveEventSchema.safeParse(JSON.parse(data)).data;
  } catch {
    return undefined;
  }
}

/** One `GET /events` response, given up on when no byte has arrived for `SILENCE_MS`. */
async function* connection(http: Http, controller: AbortController): AsyncGenerator<LiveEvent> {
  const { signal } = controller;
  let silence = setTimeout(() => controller.abort(), SILENCE_MS);
  const heard = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, output) {
      clearTimeout(silence);
      silence = setTimeout(() => controller.abort(), SILENCE_MS);
      output.enqueue(chunk);
    },
  });
  try {
    const { body } = await http.request("/events", { signal });
    if (!body) return;
    for await (const frame of sseFrames(body.pipeThrough(heard, { signal }))) {
      const event = eventOf(frame.data);
      if (event) yield event;
    }
  } finally {
    clearTimeout(silence);
    controller.abort();
  }
}

/** The events of June's live channel, over as many connections as it takes. */
export async function* liveEvents(http: Http, signal?: AbortSignal): AsyncGenerator<LiveEvent> {
  const stopped = new AbortController();
  let current = new AbortController();
  onAbort(signal, () => {
    stopped.abort();
    current.abort();
  });
  let attempt = 0;
  while (!stopped.signal.aborted) {
    current = new AbortController();
    const started = Date.now();
    try {
      for await (const event of connection(http, current)) {
        if (event.type !== "ready") attempt = 0;
        yield event;
      }
    } catch (error) {
      // Anything but a `JuneError` is the body breaking, or being given up on: a reconnect.
      if (error instanceof JuneError && !RETRIED.has(error.kind)) throw error;
    }
    if (stopped.signal.aborted) return;
    if (Date.now() - started >= HELD_MS) attempt = 0;
    await sleepUnlessAborted(BACKOFF_MS[attempt] ?? LONGEST_BACKOFF_MS, stopped.signal);
    attempt += 1;
  }
}
