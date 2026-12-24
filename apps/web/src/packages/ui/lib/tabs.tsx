import { Tabs as TabsPrimitive } from "radix-ui";
import type { KeyboardEvent, ReactNode } from "react";
import { Dot, stateTones } from "./dot.tsx";
import { focusRing, insetFocusRing } from "./recipes.ts";

// A tab's states, in words a screen reader can say.
const stateLabels = {
  busy: "June is replying",
  live: "June is working",
  failed: "A job failed",
} as const;

export type TabItem = {
  readonly value: string;
  /** Truncated at the tab's widest, and shown in full as the tooltip. */
  readonly label: string;
  /** Shown as a dot after the label, and read out as part of the tab's name. */
  readonly state?: keyof typeof stateTones;
  readonly panel?: ReactNode;
};

export type TabsProps = {
  /** Names the tab list. */
  readonly label: string;
  readonly value: string;
  readonly onValueChange: (value: string) => void;
  readonly tabs: readonly TabItem[];
  /** Makes the tabs closable: a × on each, and Delete or Backspace on the focused one. */
  readonly onClose?: (value: string) => void;
  /** A `+` after the last tab, named by `label`. */
  readonly add?: { readonly label: string; readonly onAdd: () => void };
};

// The ring sits inside the tab: the strip scrolls, so one outside it would be clipped.
const trigger = `flex min-w-0 cursor-pointer items-center gap-1p5 px-3 ${insetFocusRing}`;
const frame =
  "group flex max-w-tab-max shrink-0 items-stretch border-r border-border text-muted has-data-[state=active]:bg-bg has-data-[state=active]:text-text";
// Seen on the open tab and under the pointer.
const closer =
  "invisible mr-1p5 -ml-1p5 size-4 shrink-0 cursor-pointer self-center rounded-sm text-muted group-hover:visible group-has-data-[state=active]:visible hover:bg-selection hover:text-text";
const adder = `w-control shrink-0 cursor-pointer text-muted hover:bg-selection hover:text-text ${insetFocusRing}`;

/** The tab beside this one, the one before first: where the focus goes when it closes. */
function neighbour(tab: HTMLElement): HTMLElement | null {
  const own = tab.parentElement;
  const beside = own?.previousElementSibling ?? own?.nextElementSibling;
  return beside?.querySelector<HTMLElement>('[role="tab"]') ?? null;
}

type TabProps = {
  readonly tab: TabItem;
  readonly onClose: TabsProps["onClose"];
};

/** One tab and, when tabs close, its ×. */
function Tab({ tab, onClose }: TabProps) {
  const closeByKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (!onClose || (event.key !== "Delete" && event.key !== "Backspace")) return;
    event.preventDefault();
    // Focused first: that opens it, so the tab that goes is no longer the open one.
    neighbour(event.currentTarget)?.focus();
    onClose(tab.value);
  };
  return (
    <div role="presentation" className={frame}>
      <TabsPrimitive.Trigger
        value={tab.value}
        title={tab.label}
        aria-keyshortcuts={onClose ? "Delete" : undefined}
        onKeyDown={closeByKey}
        className={trigger}
      >
        <span className="truncate">{tab.label}</span>
        {tab.state ? <Dot tone={stateTones[tab.state]} label={stateLabels[tab.state]} /> : null}
      </TabsPrimitive.Trigger>
      {onClose ? (
        // A tab list may hold only tabs, so this one is for the pointer alone.
        <button
          type="button"
          aria-hidden="true"
          tabIndex={-1}
          title={`Close ${tab.label}`}
          onClick={() => onClose(tab.value)}
          className={closer}
        >
          ×
        </button>
      ) : null}
    </div>
  );
}

function Panel({ tab }: { readonly tab: TabItem }) {
  return (
    <TabsPrimitive.Content
      value={tab.value}
      // With nothing in it there is nothing to tab to.
      {...(tab.panel === undefined ? { tabIndex: -1 } : {})}
      className={focusRing}
    >
      {tab.panel}
    </TabsPrimitive.Content>
  );
}

export function Tabs({ label, value, onValueChange, tabs, onClose, add }: TabsProps) {
  return (
    <TabsPrimitive.Root value={value} onValueChange={onValueChange} className="min-w-0 text-body">
      <div className="flex h-titlebar [scrollbar-width:none] overflow-x-auto border-b border-border bg-panel">
        <TabsPrimitive.List aria-label={label} className="flex shrink-0">
          {tabs.map((tab) => (
            <Tab key={tab.value} tab={tab} onClose={onClose} />
          ))}
        </TabsPrimitive.List>
        {add ? (
          <button
            type="button"
            aria-label={add.label}
            title={add.label}
            onClick={add.onAdd}
            className={adder}
          >
            +
          </button>
        ) : null}
      </div>
      {/* Every tab has its panel element, so no tab points at a missing one. */}
      {tabs.map((tab) => (
        <Panel key={tab.value} tab={tab} />
      ))}
    </TabsPrimitive.Root>
  );
}
