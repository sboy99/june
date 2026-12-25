import type { MemoryId } from "@june/contracts/ids";
import type { Memory } from "@june/contracts/memory";
import { createStore } from "zustand/vanilla";
import { JuneError } from "../errors.ts";
import { keyValue } from "../key-value.ts";

/** How long a forget waits, and so can be undone. */
export const UNDO_WINDOW_MS = 5000;

export interface Forgetting {
  readonly id: MemoryId;
  /** In lower case; empty for a Memory without one. */
  readonly key: string;
  /** What to call the Memory: its key, or what it holds. */
  readonly name: string;
  /** Not once the delete has been sent. */
  readonly undoable: boolean;
}

export interface ForgetsState {
  /** The forgets that are waiting or under way, oldest first. */
  readonly pending: readonly Forgetting[];
  /** The forgets that failed and were not dismissed, oldest first. */
  readonly failed: readonly Forgetting[];
  /** The Memories not to show: forgotten, or about to be. */
  readonly hidden: ReadonlySet<MemoryId>;
}

/** Forgets that can be undone, and what became of them. */
export interface Forgets {
  /**
   * Hides the Memory and deletes it after the undo window. Resolves once the forget is over, however
   * it ended; a failed one is in `failed`. Repeating it while it waits does nothing.
   */
  forget(memory: Pick<Memory, "id" | "content">): Promise<void>;
  /** Keeps the Memory, if its delete has not been sent. */
  undo(id: MemoryId): void;
  /** Drops a failed forget. */
  dismiss(id: MemoryId): void;
  /** Deletes now whatever waits under `key`; rejects if a delete fails. */
  settle(key: string): Promise<void>;
  subscribe(listener: () => void): () => void;
  /** The same object until something changes. */
  snapshot(): ForgetsState;
}

type Outcome = "deleted" | "undone" | "failed";

interface Held {
  /** Resolves once the forget is over, however it ended. */
  readonly over: Promise<void>;
  /** Deletes now, if that has not begun; rejects if the delete fails. */
  flush(): Promise<void>;
  /** Calls the delete off, if it has not begun. */
  cancel(): void;
}

interface HeldEvents {
  readonly onSend: () => void;
  readonly onEnd: (outcome: Outcome) => void;
}

/** A delete that waits out the undo window. */
function holdBack(remove: () => Promise<void>, { onSend, onEnd }: HeldEvents): Held {
  const settled = Promise.withResolvers<void>();
  let started = false;
  const end = (outcome: Outcome, error?: unknown) => {
    onEnd(outcome);
    if (outcome === "failed") settled.reject(error);
    else settled.resolve();
  };
  const start = () => {
    if (started) return false;
    started = true;
    clearTimeout(timer);
    return true;
  };
  const flush = () => {
    if (start()) {
      onSend();
      remove().then(
        () => end("deleted"),
        // Gone already is what was asked for.
        (error: unknown) => {
          const gone = error instanceof JuneError && error.kind === "not_found";
          end(gone ? "deleted" : "failed", error);
        },
      );
    }
    return settled.promise;
  };
  // A failure is not lost here: `onEnd` was told of it.
  const over = settled.promise.catch(() => undefined);
  const timer = setTimeout(() => void flush().catch(() => undefined), UNDO_WINDOW_MS);
  const cancel = () => {
    if (start()) end("undone");
  };
  return { over, flush, cancel };
}

const without = (forgets: readonly Forgetting[], id: MemoryId) =>
  forgets.filter((forget) => forget.id !== id);

const except = (ids: ReadonlySet<MemoryId>, id: MemoryId) =>
  new Set([...ids].filter((other) => other !== id));

function toForgetting({ id, content }: Pick<Memory, "id" | "content">): Forgetting {
  const { key } = keyValue(content);
  return { id, key: key.toLowerCase(), name: key || content, undoable: true };
}

function createForgetsStore() {
  const store = createStore<ForgetsState>(() => ({ pending: [], failed: [], hidden: new Set() }));
  return {
    subscribe: (listener: () => void) => store.subscribe(listener),
    snapshot: store.getState,
    began: (forget: Forgetting) =>
      store.setState(({ pending, failed, hidden }) => ({
        pending: [...pending, forget],
        failed: without(failed, forget.id),
        hidden: new Set([...hidden, forget.id]),
      })),
    sent: (id: MemoryId) =>
      store.setState(({ pending }) => ({
        pending: pending.map((forget) =>
          forget.id === id ? { ...forget, undoable: false } : forget,
        ),
      })),
    ended: (forget: Forgetting, outcome: Outcome) =>
      store.setState(({ pending, failed, hidden }) => ({
        pending: without(pending, forget.id),
        failed: outcome === "failed" ? [...failed, { ...forget, undoable: false }] : failed,
        // A list read before the delete may still hold a deleted Memory, so it stays hidden.
        hidden: outcome === "deleted" ? hidden : except(hidden, forget.id),
      })),
    dismiss: (id: MemoryId) => store.setState(({ failed }) => ({ failed: without(failed, id) })),
  };
}

/** The queue of held-back deletes, each made with `remove`. */
export function createForgetQueue(remove: (id: MemoryId) => Promise<void>) {
  const state = createForgetsStore();
  const queued = new Map<MemoryId, Held>();
  const flush = async (ids: readonly MemoryId[]) => {
    await Promise.all(ids.map((id) => queued.get(id)?.flush()));
  };

  const forgets: Forgets = {
    forget: (memory) => {
      const known = queued.get(memory.id);
      if (known) return known.over;
      const forgetting = toForgetting(memory);
      const held = holdBack(() => remove(forgetting.id), {
        onSend: () => state.sent(forgetting.id),
        onEnd: (outcome) => {
          queued.delete(forgetting.id);
          state.ended(forgetting, outcome);
        },
      });
      queued.set(forgetting.id, held);
      state.began(forgetting);
      return held.over;
    },
    undo: (id) => queued.get(id)?.cancel(),
    dismiss: state.dismiss,
    settle: (key) => {
      const wanted = key.toLowerCase();
      const due = state.snapshot().pending.filter((forget) => forget.key === wanted);
      return flush(due.map((forget) => forget.id));
    },
    subscribe: state.subscribe,
    snapshot: state.snapshot,
  };

  return { forgets, flushAll: () => flush([...queued.keys()]) };
}
