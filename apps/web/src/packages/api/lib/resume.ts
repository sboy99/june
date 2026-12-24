import type { StreamEvent } from "@june/contracts/stream";
import { JuneError } from "../errors.ts";

/**
 * The wait before each reconnect in a row. Any event received starts the list again. Together they
 * outlast the 30 seconds June keeps a Turn nobody is reading (ADR-0014).
 */
const BACKOFF_MS = [250, 1000, 4000, 8000, 8000, 8000, 8000] as const;

interface ResumeOptions {
  readonly lastEventId: number | undefined;
  readonly signal: AbortSignal | undefined;
  readonly sleep: (ms: number) => Promise<void>;
  /** `connect` can find the Turn again before it has given an event. */
  readonly rejoinable?: boolean;
}

/**
 * The events of `connect`, reconnecting after a network drop from the last event seen (the
 * `Last-Event-ID` of SSE). Events without an id cannot be resumed after, so that drop is thrown, as
 * is one before the first event when the Turn is not `rejoinable`.
 */
export async function* resumable(
  connect: (lastEventId: number | undefined) => AsyncIterable<StreamEvent>,
  { lastEventId, signal, sleep, rejoinable = false }: ResumeOptions,
): AsyncGenerator<StreamEvent> {
  let seen = lastEventId;
  let attempt = 0;
  let yielded = false;
  while (!signal?.aborted) {
    try {
      for await (const event of connect(seen)) {
        seen = event.id ?? seen;
        attempt = 0;
        yielded = true;
        yield event;
      }
      return;
    } catch (error) {
      if (signal?.aborted) return;
      const delay = BACKOFF_MS[attempt];
      const dropped = error instanceof JuneError && error.kind === "network";
      const resumes = seen !== undefined || (rejoinable && !yielded);
      if (!dropped || !resumes || delay === undefined) throw error;
      attempt += 1;
      await sleep(delay);
    }
  }
}
