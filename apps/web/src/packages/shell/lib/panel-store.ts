import { create, type StoreApi, type UseBoundStore } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { overlayQuery, type Side } from "./breakpoints.ts";
import { safeStorage } from "./safe-storage.ts";

export type PanelState = Readonly<Record<Side, boolean>> & {
  readonly toggle: (side: Side) => void;
};

const STORAGE_KEY = "june.panels";

/** The sides that were saved as open or closed. Anything else in storage is ignored. */
function savedSides(saved: unknown): Partial<Record<Side, boolean>> {
  if (typeof saved !== "object" || saved === null) return {};
  return Object.fromEntries(
    Object.entries(saved).filter(
      ([side, open]) => (side === "left" || side === "right") && typeof open === "boolean",
    ),
  );
}

function createPanelStore(): UseBoundStore<StoreApi<PanelState>> {
  return create<PanelState>()(
    persist(
      (set) => ({
        // With nothing saved, a sidebar that would cover the content starts closed.
        left: !overlayQuery("left").matches,
        right: !overlayQuery("right").matches,
        toggle: (side) => set((state) => ({ ...state, [side]: !state[side] })),
      }),
      {
        name: STORAGE_KEY,
        storage: createJSONStorage(() => safeStorage),
        partialize: ({ left, right }) => ({ left, right }),
        merge: (saved, current) => ({ ...current, ...savedSides(saved) }),
      },
    ),
  );
}

let store: UseBoundStore<StoreApi<PanelState>> | undefined;

/** The app's one panel store, built on first use: it reads the page it is built in. */
export function panelStore(): UseBoundStore<StoreApi<PanelState>> {
  store ??= createPanelStore();
  return store;
}
