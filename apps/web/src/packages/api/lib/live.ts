import type { Approval } from "@june/contracts/approvals";
import { type LiveEvent, liveEventSchema } from "@june/contracts/events";
import type { Run } from "@june/contracts/schedules";
import { onAbort } from "./abort.ts";

/** The fake's `GET /events`. */
export interface LiveFeed {
  emit(event: unknown): void;
  /** `ready`, then what is emitted from then on, until `signal` aborts. */
  subscribe(signal?: AbortSignal): AsyncIterable<LiveEvent>;
}

export const approvalChanged = ({ id, sessionId, status }: Approval) => ({
  type: "approval_changed",
  approvalId: id,
  sessionId,
  status,
});

export const jobChanged = ({ id, scheduleId, sessionId, status }: Run) => ({
  type: "job_changed",
  scheduleId,
  runId: id,
  sessionId,
  status,
});

export function createLiveFeed(): LiveFeed {
  let listeners: readonly ((event: LiveEvent) => void)[] = [];

  async function* subscribe(signal?: AbortSignal): AsyncGenerator<LiveEvent> {
    let queue: readonly LiveEvent[] = [{ type: "ready" }];
    let wake = () => {};
    const listener = (event: LiveEvent) => {
      queue = [...queue, event];
      wake();
    };
    listeners = [...listeners, listener];
    onAbort(signal, () => wake());
    try {
      while (!signal?.aborted) {
        const [next, ...rest] = queue;
        if (next) {
          queue = rest;
          yield next;
        } else {
          await new Promise<void>((resolve) => {
            wake = resolve;
          });
        }
      }
    } finally {
      listeners = listeners.filter((other) => other !== listener);
    }
  }

  return {
    emit: (event) => {
      const parsed = liveEventSchema.parse(event);
      for (const listener of listeners) listener(parsed);
    },
    subscribe,
  };
}
