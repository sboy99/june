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
  /** Cancels the Turn once its running tool, if any, has finished. False when it had ended. */
  cancel(): boolean;
  /**
   * The events after `lastEventId`, as the Turn emits them. An aborted `signal` stops the reading,
   * and the Turn runs on.
   */
  read(lastEventId?: number, signal?: AbortSignal): AsyncGenerator<StreamEvent>;
}

/** The Turn of a request that was aborted before it left. */
export const unstartedTurn: Turn = {
  outcome: () => ({ events: [], partial: true }),
  cancel: () => false,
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
 * True while a tool has started and not answered. An asked call is not one until its ask has been
 * answered.
 */
const isToolRunning = (
  events: readonly StreamEvent[],
  isPending: (approvalId: string) => boolean,
) =>
  events.some(
    (call) =>
      call.type === "tool_call" &&
      !events.some(
        (event) =>
          (event.type === "tool_result" ||
            (event.type === "approval_required" && isPending(event.approvalId))) &&
          event.callId === call.callId,
      ),
  );

/**
 * A Turn that runs `script` from now on, read or not, and keeps every event it has emitted, so a
 * reader can come back for the rest. Ids count from 1.
 */
export function createTurn(
  script: AsyncIterator<StreamEventInput>,
  onEnd: (outcome: Outcome) => void,
  /** True while an ask of this Turn waits for its answer. */
  isPending: (approvalId: string) => boolean = () => false,
): Turn {
  let events: readonly StreamEvent[] = [];
  let outcome: Outcome | undefined;
  let failure: JuneError | undefined;
  let cancelled = false;
  const changes = createNotifier();

  const end = (partial: boolean) => {
    if (outcome) return;
    outcome = { events, partial };
    onEnd(outcome);
  };

  const emit = (input: StreamEventInput) => {
    const event = streamEventSchema.parse({ ...input, id: events.length + 1 });
    events = [...events, event];
    return event;
  };

  /** As the server does: a tool already running finishes first, and its result is kept. */
  const finishCancel = () => {
    if (!cancelled || outcome || isToolRunning(events, isPending)) return;
    emit({ type: "done", partial: true, stopReason: "cancelled" });
    end(true);
    changes.notify();
  };

  const run = async () => {
    while (!outcome) {
      const next = await script.next();
      if (outcome) return;
      if (next.done) end(false);
      else {
        const event = emit(next.value);
        if (event.type === "done" || event.type === "error") end(false);
        finishCancel();
      }
      changes.notify();
    }
  };

  async function* read(lastEventId = 0, signal?: AbortSignal): AsyncGenerator<StreamEvent> {
    // Wakes a reader that is waiting for the next event.
    signal?.addEventListener("abort", changes.notify, { once: true });
    for (let index = lastEventId; !signal?.aborted; ) {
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
    cancel: () => {
      if (outcome) return false;
      cancelled = true;
      finishCancel();
      return true;
    },
    read,
  };
}
