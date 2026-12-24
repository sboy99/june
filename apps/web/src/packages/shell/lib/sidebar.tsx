import { type ReactNode, useLayoutEffect, useRef } from "react";
import { formatShortcut } from "../../shortcuts/index.ts";
import { IconButton, Kbd } from "../../ui/index.ts";
import type { PanelMode, Side } from "./breakpoints.ts";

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
  readonly side: Side;
  readonly mode: PanelMode;
  /** The combo that toggles this sidebar, as `useShortcut` takes it. */
  readonly combo: string;
  readonly onClose: () => void;
  /** Called when the sidebar closes around the focused element, which would leave focus nowhere. */
  readonly onFocusLost: () => void;
};

export function Sidebar(props: SidebarProps) {
  const { side, title, content, mode, combo, onClose, onFocusLost } = props;
  const panel = useRef<HTMLElement>(null);
  // A layout effect's cleanup runs while the closing panel is still in the page.
  useLayoutEffect(() => {
    const element = panel.current;
    return () => {
      if (element?.contains(document.activeElement)) onFocusLost();
    };
  }, [onFocusLost]);
  const { Element, recipe, overlay } = sides[side];
  const position = mode === "overlay" ? `absolute inset-y-0 z-20 ${overlay}` : "";
  return (
    <Element
      ref={panel}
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
