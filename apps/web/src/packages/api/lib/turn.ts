import { type StreamEvent, type StreamEventInput, streamEventSchema } from "@june/contracts/stream";
import { JuneError } from "../errors.ts";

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
   * The events after `lastEventId`, as the Turn emits them. An aborted `signal` stops the reading;
   * `abort` is what ends the Turn, and stops every reader of a Turn that was still running.
   */
  read(lastEventId?: number, signal?: AbortSignal): AsyncGenerator<StreamEvent>;
}

/** A Turn that was aborted before it began. */
export const unstartedTurn: Turn = {
  outcome: () => ({ events: [], partial: true }),
  abort: () => {},
  async *read() {},
};

/** Wakes every reader waiting for the Turn to change. */
function createNotifier() {
  let changed = Promise.withResolvers<void>();
  return {
    next: () => changed.promise,
    notify: () => {
      changed.resolve();
      changed = Promise.withResolvers();
    },
  };
}

/**
 * A Turn that runs `script` from now on, read or not, and keeps every event it has emitted, so a
 * reader can come back for the rest. Ids count from 1.
 */
export function createTurn(
  script: AsyncIterator<StreamEventInput>,
  onEnd: (outcome: Outcome) => void,
): Turn {
  let events: readonly StreamEvent[] = [];
  let outcome: Outcome | undefined;
  let failure: JuneError | undefined;
  let aborted = false;
  const changes = createNotifier();

  const end = (partial: boolean) => {
    if (outcome) return;
    outcome = { events, partial };
    onEnd(outcome);
  };

  const run = async () => {
    while (!outcome) {
      const next = await script.next();
      if (outcome) return;
      if (next.done) end(false);
      else {
        const event = streamEventSchema.parse({ ...next.value, id: events.length + 1 });
        events = [...events, event];
        if (event.type === "done" || event.type === "error") end(false);
      }
      changes.notify();
    }
  };

  async function* read(lastEventId = 0, signal?: AbortSignal): AsyncGenerator<StreamEvent> {
    for (let index = lastEventId; !signal?.aborted && !aborted; ) {
      const event = events[index];
      if (event) {
        index += 1;
        yield event;
        continue;
      }
      if (failure) throw failure;
      if (outcome) return;
      await changes.next();
    }
  }

  run().catch((cause: unknown) => {
    failure = new JuneError("server", "the Turn failed", { cause });
    end(true);
    changes.notify();
  });

  return {
    outcome: () => outcome,
    abort: () => {
      if (outcome) return;
      aborted = true;
      end(true);
      changes.notify();
    },
    read,
  };
}
