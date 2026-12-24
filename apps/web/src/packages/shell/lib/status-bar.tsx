import type { ReactNode } from "react";
import { formatShortcut } from "../../shortcuts/index.ts";
import { LeftPanelIcon, RightPanelIcon } from "../../ui/icons.ts";
import { Toggle } from "../../ui/index.ts";
import type { Panel } from "./panel.ts";

const statusGroup = "flex min-w-0 items-center gap-3 self-stretch overflow-hidden";

const icons = { left: LeftPanelIcon, right: RightPanelIcon } as const;

/** The status bar toggle: the only way back to a closed sidebar, so it never hides. */
function PanelToggle({ side, open, combo, toggleLabel, onToggle, toggleRef }: Panel) {
  const Icon = icons[side];
  return (
    <Toggle
      ref={toggleRef}
      label={toggleLabel}
      title={`${toggleLabel} (${formatShortcut(combo)})`}
      pressed={open}
      onPressedChange={onToggle}
    >
      <Icon />
    </Toggle>
  );
}

export type StatusBarProps = {
  readonly left: Panel;
  readonly right: Panel;
  readonly statusLeft: ReactNode;
  readonly statusRight: ReactNode;
};

export function StatusBar({ left, right, statusLeft, statusRight }: StatusBarProps) {
  return (
    <footer className="flex h-statusbar shrink-0 items-center gap-3 border-t border-border bg-chrome px-1 text-small whitespace-nowrap">
      <PanelToggle {...left} />
      <div className={statusGroup}>{statusLeft}</div>
      <span className="flex-1" />
      <div className={statusGroup}>{statusRight}</div>
      <PanelToggle {...right} />
    </footer>
  );
}
