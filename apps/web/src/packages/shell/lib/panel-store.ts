import { z } from "zod";
import { create, type StoreApi, type UseBoundStore } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { createSafeStorage } from "../../storage/index.ts";
import { overlayQuery, type Side } from "./breakpoints.ts";

type Sides = Readonly<Record<Side, boolean>>;

export type PanelState = Sides & {
  /** The sides the user has toggled, as they left them. Only these are saved. */
  readonly chosen: Partial<Sides>;
  readonly toggle: (side: Side) => void;
};

const STORAGE_KEY = "june.panels";

// Whatever does not parse counts as never saved, side by side.
const savedSide = z.boolean().optional().catch(undefined);
const savedSides = z.object({ left: savedSide, right: savedSide }).catch({});

/**
 * Below the left breakpoint both sidebars lie over the content, so two open ones would cover each
 * other: only `keep` stays open there. Closing the other is not the user's choice, so not saved.
 */
function uncovered({ left, right }: Sides, keep: Side): Sides {
  if (!(left && right && overlayQuery("left").matches)) return { left, right };
  return { left: keep === "left", right: keep === "right" };
}

/** Each side as the user left it. An untouched one that would cover the content starts closed. */
function opening(chosen: Partial<Sides>): Sides {
  return uncovered(
    {
      left: chosen.left ?? !overlayQuery("left").matches,
      right: chosen.right ?? !overlayQuery("right").matches,
    },
    "left",
  );
}

function createPanelStore(): UseBoundStore<StoreApi<PanelState>> {
  return create<PanelState>()(
    persist(
      (set) => ({
        ...opening({}),
        chosen: {},
        toggle: (side) =>
          set((state) => {
            const open = !state[side];
            return {
              ...uncovered({ left: state.left, right: state.right, [side]: open }, side),
              chosen: { ...state.chosen, [side]: open },
            };
          }),
      }),
      {
        name: STORAGE_KEY,
        storage: createJSONStorage(() => createSafeStorage("panels")),
        partialize: ({ chosen }) => chosen,
        merge: (saved, current) => {
          const chosen = savedSides.parse(saved);
          return { ...current, ...opening(chosen), chosen };
        },
      },
    ),
  );
}

let store: UseBoundStore<StoreApi<PanelState>> | undefined;

/** The app's one panel store, built on first use: it reads the page it is built in. */
export function panelStore(): UseBoundStore<StoreApi<PanelState>> {
  if (store) return store;
  const built = createPanelStore();
  // Lives as long as the store does, which is as long as the page.
  overlayQuery("left").addEventListener("change", () => {
    built.setState((state) => uncovered(state, "left"));
  });
  store = built;
  return built;
}
