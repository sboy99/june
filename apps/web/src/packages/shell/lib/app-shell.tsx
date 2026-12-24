import type { ReactNode } from "react";
import { useShortcut } from "../../shortcuts/index.ts";
import { LeftPanelIcon, RightPanelIcon } from "../../ui/icons.ts";
import { Toggle } from "../../ui/index.ts";
import { type PanelSlot, Sidebar } from "./sidebar.tsx";
import { usePanels } from "./use-panels.ts";

export type AppShellProps = {
  /** Where the user is, after "june" in the title bar. */
  readonly breadcrumb: ReactNode;
  readonly titleActions: ReactNode;
  readonly tabs: ReactNode;
  readonly viewSwitch: ReactNode;
  readonly view: ReactNode;
  readonly left: PanelSlot;
  readonly right: PanelSlot;
  readonly statusLeft: ReactNode;
  readonly statusRight: ReactNode;
};

const LEFT_COMBO = "mod+b";
const RIGHT_COMBO = "mod+alt+b";

const dot = "size-2p5 rounded-full bg-traffic";
const statusGroup = "flex min-w-0 items-center gap-3 self-stretch overflow-hidden";

/** The status bar toggle: the only way back to a closed sidebar, so it never hides. */
function PanelToggle({ title, open, onToggle, icon }: PanelToggleProps) {
  return (
    <Toggle label={`Toggle ${title.toLowerCase()} panel`} pressed={open} onPressedChange={onToggle}>
      {icon}
    </Toggle>
  );
}

type PanelToggleProps = {
  readonly title: string;
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly icon: ReactNode;
};

export function AppShell(props: AppShellProps) {
  const panels = usePanels();
  // Neither combo types anything, so both fire from the composer too.
  useShortcut(LEFT_COMBO, panels.toggleLeft, {
    allowInInputs: true,
    description: `Toggle ${props.left.title.toLowerCase()} panel`,
  });
  useShortcut(RIGHT_COMBO, panels.toggleRight, {
    allowInInputs: true,
    description: `Toggle ${props.right.title.toLowerCase()} panel`,
  });
  return (
    <div className="flex h-dvh flex-col bg-bg text-body text-text">
      <header className="flex h-titlebar shrink-0 items-center gap-2p5 border-b border-border bg-chrome pr-2 pl-3">
        <span aria-hidden="true" className="flex gap-1p5 max-phone:hidden">
          <span className={dot} />
          <span className={dot} />
          <span className={dot} />
        </span>
        <strong>june</strong>
        <span className="min-w-0 truncate text-muted max-phone:hidden">{props.breadcrumb}</span>
        <span className="flex-1" />
        {props.titleActions}
      </header>
      <div className="relative flex min-h-0 flex-1">
        {panels.left && (
          <Sidebar
            side="left"
            {...props.left}
            mode={panels.mode.left}
            combo={LEFT_COMBO}
            onClose={panels.toggleLeft}
          />
        )}
        <main className="flex min-w-0 flex-1 flex-col">
          {/* The tabs draw their own bottom border over their wrapper's. */}
          <div className="flex h-titlebar shrink-0 bg-panel">
            <div className="min-w-0 flex-1 border-b border-border">{props.tabs}</div>
            <div className="flex items-center border-b border-l border-border px-2">
              {props.viewSwitch}
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-auto">{props.view}</div>
        </main>
        {panels.right && (
          <Sidebar
            side="right"
            {...props.right}
            mode={panels.mode.right}
            combo={RIGHT_COMBO}
            onClose={panels.toggleRight}
          />
        )}
      </div>
      <footer className="flex h-statusbar shrink-0 items-center gap-3 border-t border-border bg-chrome px-1 text-small whitespace-nowrap text-muted">
        <PanelToggle
          title={props.left.title}
          open={panels.left}
          onToggle={panels.toggleLeft}
          icon={<LeftPanelIcon />}
        />
        <div className={statusGroup}>{props.statusLeft}</div>
        <span className="flex-1" />
        <div className={statusGroup}>{props.statusRight}</div>
        <PanelToggle
          title={props.right.title}
          open={panels.right}
          onToggle={panels.toggleRight}
          icon={<RightPanelIcon />}
        />
      </footer>
    </div>
  );
}
