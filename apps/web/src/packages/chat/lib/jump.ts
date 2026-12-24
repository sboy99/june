import type { SessionId } from "@june/contracts/ids";
import { create, type StoreApi, type UseBoundStore } from "zustand";

/** A row asked to be shown. A new object for every asking, so that asking again shows it again. */
export type JumpTarget = { readonly threadId: SessionId; readonly rowKey: string };

type JumpState = {
  readonly target: JumpTarget | null;
  readonly aim: (target: JumpTarget | null) => void;
};

/** Held outside the log, which is not there while another thread or view is open. */
export const useJumpStore: UseBoundStore<StoreApi<JumpState>> = create<JumpState>()((set) => ({
  target: null,
  aim: (target) => set({ target }),
}));
