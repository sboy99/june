import type { Memory } from "@june/contracts/memory";
import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { createStore, useStore } from "zustand";
import type { JuneClient } from "../../api/client.ts";
import { keyValue } from "../../api/key-value.ts";
import { queryKeys, useJuneClient } from "../../api/react.ts";

export type Forgetting = {
  readonly id: Memory["id"];
  /** Empty for a Memory without one. */
  readonly key: string;
  readonly name: string;
  /** Gone once the delete has been sent. */
  readonly undo?: (() => void) | undefined;
};

type State = {
  readonly waiting: readonly Forgetting[];
  readonly failed: readonly Forgetting[];
  /** Deleted, though a list read before the delete may still hold them. */
  readonly deleted: readonly Memory["id"][];
};

const without = (entries: readonly Forgetting[], id: Memory["id"]) =>
  entries.filter((entry) => entry.id !== id);

/**
 * The forgets that are not over, and those that failed. They are kept by client, not by a view, so
 * that moving between views loses neither an Undo nor a failure.
 */
function createForgets(client: JuneClient, queryClient: QueryClient) {
  const store = createStore<State>(() => ({ waiting: [], failed: [], deleted: [] }));
  const refresh = () => void queryClient.invalidateQueries({ queryKey: queryKeys.memory.all });
  const drop = (id: Memory["id"]) =>
    store.setState(({ waiting }) => ({ waiting: without(waiting, id) }));
  const dismiss = (id: Memory["id"]) =>
    store.setState(({ failed }) => ({ failed: without(failed, id) }));

  const forget = ({ id, content }: Memory) => {
    // A second Undo for the same delete would call nothing off.
    if (store.getState().waiting.some((entry) => entry.id === id)) return;
    const { key } = keyValue(content);
    const entry = { id, key: key.toLowerCase(), name: key || content };
    const controller = new AbortController();
    const undo = () => {
      controller.abort();
      drop(id);
      refresh();
    };
    dismiss(id);
    store.setState(({ waiting }) => ({ waiting: [...waiting, { ...entry, undo }] }));
    const sent = () =>
      store.setState(({ waiting }) => ({
        waiting: waiting.map((other) => (other.id === id ? entry : other)),
      }));
    client.memory
      .forget(id, { signal: controller.signal, onSend: sent })
      .then(() => {
        // An Undo resolves the forget too.
        if (controller.signal.aborted) return;
        store.setState(({ deleted }) => ({ deleted: [...deleted, id] }));
      })
      .catch(() => store.setState(({ failed }) => ({ failed: [...failed, entry] })))
      .finally(() => {
        drop(id);
        refresh();
      });
    refresh();
  };

  /** Deletes now whatever is still waiting to be forgotten under `key`. */
  const settle = async (key: string) => {
    const due = store.getState().waiting.filter((entry) => entry.key === key);
    await Promise.all(due.map(({ id }) => client.memory.forget(id, { now: true })));
  };

  return { store, forget, settle, dismiss };
}

const byClient = new WeakMap<JuneClient, ReturnType<typeof createForgets>>();

function useForgetStore() {
  const client = useJuneClient();
  const queryClient = useQueryClient();
  const known = byClient.get(client);
  if (known) return known;
  const next = createForgets(client, queryClient);
  byClient.set(client, next);
  return next;
}

/** What forgets and what calls a forget off, without reading the list of them. */
export function useForget() {
  const { forget, settle, dismiss } = useForgetStore();
  return { forget, settle, dismiss };
}

/** Whether a Memory is forgotten, or about to be, and so is not to be shown. */
export function useIsForgotten(): (id: Memory["id"]) => boolean {
  const { store } = useForgetStore();
  const waiting = useStore(store, (state) => state.waiting);
  const deleted = useStore(store, (state) => state.deleted);
  return (id) => deleted.includes(id) || waiting.some((entry) => entry.id === id);
}

/** The forgets that are waiting or under way, and those that failed, each oldest first. */
export function useForgets(): State {
  return useStore(useForgetStore().store);
}
