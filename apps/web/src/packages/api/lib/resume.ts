import type { StreamEvent } from "@june/contracts/stream";
import { JuneError } from "../errors.ts";

/** The wait before each reconnect in a row. Any event received starts the list again. */
const BACKOFF_MS = [250, 1000, 4000] as const;

interface ResumeOptions {
  readonly lastEventId: number | undefined;
  readonly signal: AbortSignal | undefined;
  readonly sleep: (ms: number) => Promise<void>;
}

/**
 * The events of `connect`, reconnecting after a network drop from the last event seen (the
 * `Last-Event-ID` of SSE). A stream that gave no id cannot be resumed, so its drop is thrown.
 */
export async function* resumable(
  connect: (lastEventId: number | undefined) => AsyncIterable<StreamEvent>,
  { lastEventId, signal, sleep }: ResumeOptions,
): AsyncGenerator<StreamEvent> {
  let seen = lastEventId;
  let attempt = 0;
  while (!signal?.aborted) {
    try {
      for await (const event of connect(seen)) {
        seen = event.id ?? seen;
        attempt = 0;
        yield event;
      }
      return;
    } catch (error) {
      if (signal?.aborted) return;
      const delay = BACKOFF_MS[attempt];
      const dropped = error instanceof JuneError && error.kind === "network";
      if (!dropped || seen === undefined || delay === undefined) throw error;
      attempt += 1;
      await sleep(delay);
    }
  }
}
