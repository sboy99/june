import { type RefObject, useCallback, useRef } from "react";
import { useShortcut } from "../../shortcuts/index.ts";
import type { PanelMode, Side } from "./breakpoints.ts";
import type { PanelSlot } from "./sidebar.tsx";
import type { Panels } from "./use-panels.ts";

/** Neither combo types anything, so both fire from the composer too. */
const combos: Readonly<Record<Side, string>> = { left: "mod+b", right: "mod+alt+b" };

/** One side of the frame: what fills its sidebar, how it stands and how to toggle it. */
export type Panel = PanelSlot & {
  readonly side: Side;
  readonly open: boolean;
  readonly mode: PanelMode;
  readonly combo: string;
  readonly toggleLabel: string;
  readonly onToggle: () => void;
  readonly toggleRef: RefObject<HTMLButtonElement | null>;
  readonly focusToggle: () => void;
};

export function usePanel(side: Side, slot: PanelSlot, panels: Panels): Panel {
  const toggleLabel = `Toggle ${slot.title.toLowerCase()} panel`;
  const onToggle = side === "left" ? panels.toggleLeft : panels.toggleRight;
  const toggleRef = useRef<HTMLButtonElement>(null);
  const focusToggle = useCallback(() => toggleRef.current?.focus(), []);
  useShortcut(combos[side], onToggle, { allowInInputs: true, description: toggleLabel });
  return {
    ...slot,
    side,
    open: panels[side],
    mode: panels.mode[side],
    combo: combos[side],
    toggleLabel,
    onToggle,
    toggleRef,
    focusToggle,
  };
}
