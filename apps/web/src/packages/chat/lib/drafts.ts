import { create, type StoreApi, type UseBoundStore } from "zustand";

type DraftState = {
  /** What is typed and not yet sent, by thread id. */
  readonly drafts: Readonly<Record<string, string>>;
  readonly write: (threadId: string, text: string) => void;
};

export const useDraftStore: UseBoundStore<StoreApi<DraftState>> = create<DraftState>()((set) => ({
  drafts: {},
  write: (threadId, text) => set(({ drafts }) => ({ drafts: { ...drafts, [threadId]: text } })),
}));
