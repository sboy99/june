import type { ReactNode } from "react";
import { type Panel, usePanel } from "./panel.ts";
import { type PanelSlot, Sidebar } from "./sidebar.tsx";
import { StatusBar } from "./status-bar.tsx";
import { TitleBar } from "./title-bar.tsx";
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

function PanelSidebar(panel: Panel) {
  if (!panel.open) return null;
  return <Sidebar {...panel} onClose={panel.onToggle} onFocusLost={panel.focusToggle} />;
}

type MainAreaProps = Pick<AppShellProps, "tabs" | "viewSwitch" | "view">;

function MainArea({ tabs, viewSwitch, view }: MainAreaProps) {
  return (
    <main className="flex min-w-0 flex-1 flex-col">
      {/* The tabs draw their own bottom border over their wrapper's. */}
      <div className="flex h-titlebar shrink-0 bg-panel">
        <div className="min-w-0 flex-1 border-b border-border">{tabs}</div>
        <div className="flex items-center border-b border-l border-border px-2">{viewSwitch}</div>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">{view}</div>
    </main>
  );
}

export function AppShell(props: AppShellProps) {
  const panels = usePanels();
  const left = usePanel("left", props.left, panels);
  const right = usePanel("right", props.right, panels);
  return (
    <div className="flex h-dvh flex-col bg-bg text-body text-text">
      <TitleBar breadcrumb={props.breadcrumb} titleActions={props.titleActions} />
      <div className="relative flex min-h-0 flex-1">
        <PanelSidebar {...left} />
        <MainArea tabs={props.tabs} viewSwitch={props.viewSwitch} view={props.view} />
        <PanelSidebar {...right} />
      </div>
      <StatusBar
        left={left}
        right={right}
        statusLeft={props.statusLeft}
        statusRight={props.statusRight}
      />
    </div>
  );
}
