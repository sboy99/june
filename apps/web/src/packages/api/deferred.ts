import type { MemoryId } from "@june/contracts/ids";
import type { Memory } from "@june/contracts/memory";
import type { JuneClient } from "./client.ts";
import { createForgetQueue, type Forgets } from "./lib/forget-queue.ts";

export {
  type Forgets,
  type ForgetsState,
  type Forgetting,
  UNDO_WINDOW_MS,
} from "./lib/forget-queue.ts";

export interface DeferOptions {
  /** What says the page is being left; the window, where there is one. */
  readonly page?: Pick<EventTarget, "addEventListener"> | undefined;
}

export interface DeferringClient extends JuneClient {
  readonly forgets: Forgets;
}

export const isDeferring = (client: JuneClient): client is DeferringClient => "forgets" in client;

/** The Memories to show: those of `memories` that are not in `hidden`. */
export const withoutHidden = (
  memories: readonly Memory[],
  hidden: ReadonlySet<MemoryId>,
): Memory[] => memories.filter((memory) => !hidden.has(memory.id));

/**
 * `client`, with `forgets` that hold each delete back for the undo window (ADR-0016). Meanwhile
 * `memory.list` leaves the Memory out, and a message is sent only after the delete, so that June
 * does not recall it. `memory.forget` still deletes at once.
 */
export function deferForgets(
  client: JuneClient,
  { page = globalThis.window }: DeferOptions = {},
): DeferringClient {
  const { forgets, flushAll } = createForgetQueue((id) => client.memory.forget(id));
  page?.addEventListener("pagehide", () => {
    // Each failure is also in `failed`, for a page that comes back to say so.
    void flushAll().catch(() => undefined);
  });

  return {
    ...client,
    forgets,
    memory: {
      ...client.memory,
      list: async (query) => {
        const memories = await client.memory.list(query);
        const { hidden } = forgets.snapshot();
        return withoutHidden(memories, hidden);
      },
    },
    messages: {
      ...client.messages,
      send: async (threadId, input, options) => {
        // Only when there is something to wait for, so that a send otherwise starts at once.
        if (forgets.snapshot().pending.length > 0) await flushAll();
        return client.messages.send(threadId, input, options);
      },
    },
  };
}
