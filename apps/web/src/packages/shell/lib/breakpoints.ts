import { breakpoints } from "@june/tokens/names";
import { useSyncExternalStore } from "react";

export type Side = "left" | "right";

/** Below this width, strictly, a sidebar lies over the content instead of beside it. */
const overlayBelow: Readonly<Record<Side, string>> = {
  left: breakpoints["bp-medium"],
  right: breakpoints["bp-wide"],
};

export function overlayQuery(side: Side): MediaQueryList {
  return window.matchMedia(`(width < ${overlayBelow[side]})`);
}

/** `docked` sits beside the content; `overlay` lies over it. */
export type PanelMode = "docked" | "overlay";

export function usePanelMode(side: Side): PanelMode {
  return useSyncExternalStore(
    (notify) => {
      const query = overlayQuery(side);
      query.addEventListener("change", notify);
      return () => query.removeEventListener("change", notify);
    },
    () => (overlayQuery(side).matches ? "overlay" : "docked"),
  );
}
