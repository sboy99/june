import { type LiveEvent, liveEventSchema } from "@june/contracts/events";
import { type ILiveEventLog, type ILogger, type LiveEventRecord, safeErrorText } from "@june/core";

export interface EventTiming {
  /** How often an open stream reads the change log. */
  readonly pollMs: number;
  /** A stream ends after this long, and the client's reconnect is authenticated again. */
  readonly maxStreamMs: number;
}

/** Within a second of the change, and a revoked token lasts ten minutes at most. */
const DEFAULT_TIMING: EventTiming = { pollMs: 500, maxStreamMs: 10 * 60_000 };
const BATCH_SIZE = 500;

export interface EventsDeps {
  readonly liveEvents: ILiveEventLog;
  /** The single configured user (`JUNE_USER_ID`). */
  readonly userId: string;
  readonly logger?: ILogger;
  /** Aborted when the API shuts down, which ends every open stream. */
  readonly closing?: AbortSignal;
  readonly eventTiming?: EventTiming;
  /** How many streams may be open at once. */
  readonly maxStreams?: number;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done);
  });
}

/** The row as the wire event, or null, logged, when the log holds one the contract does not. */
function toEvent({ seq, type, payload }: LiveEventRecord, logger?: ILogger): LiveEvent | null {
  const parsed = liveEventSchema.safeParse({ ...payload, type });
  if (parsed.success) return parsed.data;
  logger?.error("events.unreadable_row", { seq, type });
  return null;
}

/**
 * One client's events: `ready`, then the user's changes made from then on. The position is taken
 * before `ready`, so a client that refetches on it misses nothing. A log that cannot be read ends the
 * stream, and the client reconnects.
 */
export async function* liveEvents(
  { liveEvents: log, userId, logger, closing, eventTiming = DEFAULT_TIMING }: EventsDeps,
  gone: AbortSignal,
): AsyncGenerator<LiveEvent> {
  const { pollMs, maxStreamMs } = eventTiming;
  const ends = [gone, AbortSignal.timeout(maxStreamMs), ...(closing ? [closing] : [])];
  const signal = AbortSignal.any(ends);
  try {
    let position = await log.latest();
    yield { type: "ready" };
    while (!signal.aborted) {
      await sleep(pollMs, signal);
      if (signal.aborted) return;
      for (const row of await log.after(userId, position, BATCH_SIZE)) {
        position = row.seq;
        const event = toEvent(row, logger);
        if (event) yield event;
      }
    }
  } catch (error) {
    logger?.error("events.stream_failed", { error: safeErrorText(error) });
  }
}
