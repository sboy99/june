import { type StreamEvent, type StreamEventInput, streamEventSchema } from "@june/contracts/stream";

/** How a Turn ended: what it emitted, and whether it was cut short. */
export interface Outcome {
  readonly events: readonly StreamEvent[];
  readonly partial: boolean;
}

export interface Turn {
  /** Set once the Turn has ended. */
  outcome(): Outcome | undefined;
  abort(): void;
  /**
   * The events after `lastEventId`, running the Turn as far as the reader pulls it. An aborted
   * `signal` stops the reading; `abort` is what ends the Turn.
   */
  read(lastEventId?: number, signal?: AbortSignal): AsyncGenerator<StreamEvent>;
}

/**
 * A Turn that keeps every event it has emitted, so a reader can come back for the rest. Ids count
 * from 1.
 */
export function createTurn(
  script: AsyncIterator<StreamEventInput>,
  onEnd: (outcome: Outcome) => void,
): Turn {
  let events: readonly StreamEvent[] = [];
  let outcome: Outcome | undefined;
  let pending: Promise<void> | undefined;
  const aborted = Promise.withResolvers<void>();

  const end = (partial: boolean) => {
    if (outcome) return;
    outcome = { events, partial };
    onEnd(outcome);
  };

  const abort = () => {
    end(true);
    aborted.resolve();
  };

  const step = async () => {
    const next = await script.next();
    pending = undefined;
    if (outcome) return;
    if (next.done) return end(false);
    const event = streamEventSchema.parse({ ...next.value, id: events.length + 1 });
    events = [...events, event];
    if (event.type === "done" || event.type === "error") end(false);
  };

  async function* read(lastEventId = 0, signal?: AbortSignal): AsyncGenerator<StreamEvent> {
    for (let index = lastEventId; !signal?.aborted; ) {
      const event = events[index];
      if (event) {
        index += 1;
        yield event;
        continue;
      }
      if (outcome) return;
      pending ??= step();
      await Promise.race([pending, aborted.promise]);
    }
  }

  return { outcome: () => outcome, abort, read };
}
