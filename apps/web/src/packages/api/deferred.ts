import type { MemoryId } from "@june/contracts/ids";
import type { ForgetOptions, JuneClient } from "./client.ts";
import { JuneError } from "./errors.ts";

/** How long a forget waits, and so can be undone. */
export const UNDO_WINDOW_MS = 5000;

export interface DeferOptions {
  /** What says the page is being left; the window, where there is one. */
  readonly page?: Pick<EventTarget, "addEventListener"> | undefined;
}

interface Forget {
  readonly done: Promise<void>;
  /** Deletes now; only the first call does anything. */
  flush(): Promise<void>;
}

type Delete = () => Promise<void>;

/** A delete that waits out the undo window, and that `signal` can call off inside it. */
function createForget(
  remove: Delete,
  { signal, onSend }: ForgetOptions,
  onEnd: () => void,
): Forget {
  const settled = Promise.withResolvers<void>();
  let started = false;
  const end = (error?: unknown) => {
    onEnd();
    if (error === undefined) settled.resolve();
    else settled.reject(error);
  };
  const start = () => {
    if (started) return false;
    started = true;
    clearTimeout(timer);
    signal?.removeEventListener("abort", undo);
    return true;
  };
  const flush = () => {
    if (start()) {
      onSend?.();
      remove().then(
        () => end(),
        // Gone already is what was asked for.
        (error: unknown) =>
          end(error instanceof JuneError && error.kind === "not_found" ? undefined : error),
      );
    }
    return settled.promise;
  };
  const undo = () => {
    if (start()) end();
  };
  // Nobody to tell here: a failed delete rejects `done`, which is what `forget` answered with.
  const timer = setTimeout(() => void flush().catch(() => undefined), UNDO_WINDOW_MS);
  signal?.addEventListener("abort", undo, { once: true });
  return { done: settled.promise, flush };
}

/**
 * `client`, with every forget held back for the undo window (ADR-0016). Meanwhile `list` leaves the
 * Memory out, and a message is sent only after the delete, so that June does not recall it.
 */
export function deferForgets(
  client: JuneClient,
  { page = globalThis.window }: DeferOptions = {},
): JuneClient {
  const queued = new Map<MemoryId, Forget>();
  const flushAll = () => Promise.all([...queued.values()].map((forget) => forget.flush()));
  page?.addEventListener("pagehide", () => {
    // Each failure also rejects its `forget`, for a page that comes back to say so.
    void flushAll().catch(() => undefined);
  });

  const queue = (id: MemoryId, options: ForgetOptions): Forget => {
    const next = createForget(
      () => client.memory.forget(id),
      options,
      () => queued.delete(id),
    );
    queued.set(id, next);
    return next;
  };

  const forget = (id: MemoryId, options: ForgetOptions = {}): Promise<void> => {
    if (options.signal?.aborted) return Promise.resolve();
    const forgetting = queued.get(id) ?? queue(id, options);
    return options.now ? forgetting.flush() : forgetting.done;
  };

  return {
    ...client,
    memory: {
      ...client.memory,
      forget,
      list: async (query) => {
        // Read on both sides of the wait: a delete can end while the list is on its way.
        const before = [...queued.keys()];
        const memories = await client.memory.list(query);
        const hidden = new Set([...before, ...queued.keys()]);
        return memories.filter((memory) => !hidden.has(memory.id));
      },
    },
    messages: {
      ...client.messages,
      send: async (threadId, input, options) => {
        // Only when there is something to wait for, so that a send otherwise starts at once.
        if (queued.size > 0) await flushAll();
        return client.messages.send(threadId, input, options);
      },
    },
  };
}
