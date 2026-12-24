import type { SessionId } from "@june/contracts/ids";
import { z } from "zod";
import { create, type StoreApi, type UseBoundStore } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { createSafeStorage } from "../../storage/index.ts";

/** What this browser remembers about threads. The server keeps none of it. */
type Saved = {
  readonly activeId: string | null;
  /** Threads whose tab was closed. They stay in the Routes list. */
  readonly closedIds: readonly string[];
  /** The names the user gave threads, by id. */
  readonly titles: Readonly<Record<string, string>>;
};

export type ThreadState = Saved & {
  /** Opens a thread, and its tab with it if that was closed. */
  readonly activate: (id: SessionId) => void;
  readonly closeTab: (id: SessionId) => void;
  readonly reopenTab: (id: SessionId) => void;
  /** An empty title takes the server's back. */
  readonly rename: (id: SessionId, title: string) => void;
};

const STORAGE_KEY = "june.threads";

const EMPTY: Saved = { activeId: null, closedIds: [], titles: {} };

// Whatever does not parse counts as never saved, field by field.
const savedSchema = z
  .object({
    activeId: z.string().nullable().catch(EMPTY.activeId),
    closedIds: z.array(z.string()).catch([]),
    titles: z.record(z.string(), z.string()).catch({}),
  })
  .catch({ activeId: null, closedIds: [], titles: {} });

const without = (ids: readonly string[], id: string) => ids.filter((other) => other !== id);

export const useThreadStore: UseBoundStore<StoreApi<ThreadState>> = create<ThreadState>()(
  persist(
    (set) => ({
      ...EMPTY,
      activate: (id) =>
        set(({ closedIds }) => ({ activeId: id, closedIds: without(closedIds, id) })),
      closeTab: (id) => set(({ closedIds }) => ({ closedIds: [...without(closedIds, id), id] })),
      reopenTab: (id) => set(({ closedIds }) => ({ closedIds: without(closedIds, id) })),
      rename: (id, title) =>
        set(({ titles }) => {
          const { [id]: _, ...others } = titles;
          const name = title.trim();
          return { titles: name ? { ...others, [id]: name } : others };
        }),
    }),
    {
      name: STORAGE_KEY,
      storage: createJSONStorage(() => createSafeStorage("tabs")),
      partialize: ({ activeId, closedIds, titles }) => ({ activeId, closedIds, titles }),
      merge: (saved, current) => ({ ...current, ...savedSchema.parse(saved) }),
    },
  ),
);
