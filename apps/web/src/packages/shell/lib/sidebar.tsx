import type { ReactNode } from "react";
import { formatShortcut } from "../../shortcuts/index.ts";
import { IconButton, Kbd } from "../../ui/index.ts";
import type { PanelMode } from "./breakpoints.ts";

/** A sidebar slot: what heads the panel, and what fills it. */
export type PanelSlot = {
  readonly title: string;
  readonly content: ReactNode;
};

const sides = {
  // Only the left sidebar casts a shadow when it lies over the content.
  left: { Element: "nav", recipe: "w-sidebar-left border-r", overlay: "left-0 shadow-overlay" },
  right: { Element: "aside", recipe: "w-sidebar-right border-l", overlay: "right-0" },
} as const;

type SidebarProps = PanelSlot & {
  readonly side: "left" | "right";
  readonly mode: PanelMode;
  /** The combo that toggles this sidebar, as `useShortcut` takes it. */
  readonly combo: string;
  readonly onClose: () => void;
};

export function Sidebar({ side, title, content, mode, combo, onClose }: SidebarProps) {
  const { Element, recipe, overlay } = sides[side];
  const position = mode === "overlay" ? `absolute inset-y-0 z-20 ${overlay}` : "";
  return (
    <Element
      aria-label={title}
      data-mode={mode}
      className={`flex shrink-0 flex-col overflow-auto border-border bg-panel pt-1p5 ${recipe} ${position}`}
    >
      <div className="group flex items-center py-0p5 pr-1p5 pl-3">
        <h2 className="flex-1 text-label font-semibold text-muted uppercase">{title}</h2>
        <Kbd>{formatShortcut(combo)}</Kbd>
        <IconButton label={`Close ${title.toLowerCase()} panel`} onClick={onClose}>
          ×
        </IconButton>
      </div>
      {content}
    </Element>
  );
}
