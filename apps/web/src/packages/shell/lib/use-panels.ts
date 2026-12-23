import { type PanelMode, type Side, usePanelMode } from "./breakpoints.ts";
import { panelStore } from "./panel-store.ts";

export type Panels = {
  readonly left: boolean;
  readonly right: boolean;
  readonly mode: Readonly<Record<Side, PanelMode>>;
  readonly toggleLeft: () => void;
  readonly toggleRight: () => void;
};

export function usePanels(): Panels {
  const useStore = panelStore();
  const { left, right, toggle } = useStore();
  const mode = { left: usePanelMode("left"), right: usePanelMode("right") };
  return {
    left,
    right,
    mode,
    toggleLeft: () => toggle("left"),
    toggleRight: () => toggle("right"),
  };
}
