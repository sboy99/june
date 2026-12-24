import type { MemoryId, SessionId } from "@june/contracts/ids";
import { create, type StoreApi, type UseBoundStore } from "zustand";

/** A memory to go with a message, and the words its chip shows. */
export type Chip = {
  readonly memoryId: MemoryId;
  readonly content: string;
};

type DraftState = {
  /** What is typed and not yet sent, by thread id. */
  readonly drafts: Readonly<Record<SessionId, string>>;
  /** The memories attached to each draft, by thread id. */
  readonly chips: Readonly<Record<SessionId, readonly Chip[]>>;
  /** The next message sent is to be opened in Visualize. */
  readonly visualizeNext: boolean;
  readonly write: (threadId: SessionId, text: string) => void;
  readonly setChips: (threadId: SessionId, chips: readonly Chip[]) => void;
  readonly setVisualizeNext: (on: boolean) => void;
};

export const useDraftStore: UseBoundStore<StoreApi<DraftState>> = create<DraftState>()((set) => ({
  drafts: {},
  chips: {},
  visualizeNext: false,
  write: (threadId, text) => set(({ drafts }) => ({ drafts: { ...drafts, [threadId]: text } })),
  setChips: (threadId, next) => set(({ chips }) => ({ chips: { ...chips, [threadId]: next } })),
  setVisualizeNext: (visualizeNext) => set({ visualizeNext }),
}));
