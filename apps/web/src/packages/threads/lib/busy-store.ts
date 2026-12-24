import type { SessionId } from "@june/contracts/ids";
import { create, type StoreApi, type UseBoundStore } from "zustand";

type BusyState = {
  /** The threads June is answering a message from this page in. */
  readonly busyIds: readonly SessionId[];
  readonly mark: (threadId: SessionId, busy: boolean) => void;
};

export const useBusyStore: UseBoundStore<StoreApi<BusyState>> = create<BusyState>()((set) => ({
  busyIds: [],
  mark: (threadId, busy) =>
    set((state) => {
      // The same state when nothing changes, so that a streamed frame renders no tab.
      if (state.busyIds.includes(threadId) === busy) return state;
      const others = state.busyIds.filter((id) => id !== threadId);
      return { busyIds: busy ? [...others, threadId] : others };
    }),
}));

/** Says whether June is at work in a thread, which its tab shows. */
export const markThreadBusy = (threadId: SessionId, busy: boolean) =>
  useBusyStore.getState().mark(threadId, busy);
