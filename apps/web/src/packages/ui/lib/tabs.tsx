import { Tabs as TabsPrimitive } from "radix-ui";
import type { ReactNode } from "react";
import { Dot } from "./dot.tsx";
import { focusRing, insetFocusRing } from "./recipes.ts";

// The design's two tab states, in words a screen reader can say. An idle tab has no dot.
const states = {
  live: { tone: "live", label: "June is working" },
  failed: { tone: "fail", label: "A job failed" },
} as const;

export type TabItem = {
  readonly value: string;
  /** Truncated at the tab's widest, and shown in full as the tooltip. */
  readonly label: string;
  /** Shown as a dot after the label, and read out as part of the tab's name. */
  readonly state?: keyof typeof states;
  readonly panel?: ReactNode;
};

export type TabsProps = {
  /** Names the tab list. */
  readonly label: string;
  readonly value: string;
  readonly onValueChange: (value: string) => void;
  readonly tabs: readonly TabItem[];
};

// The ring sits inside the tab: the strip scrolls, so one outside it would be clipped.
const trigger = `flex max-w-tab-max shrink-0 cursor-pointer items-center gap-1p5 border-r border-border px-3 text-muted data-[state=active]:bg-bg data-[state=active]:text-text ${insetFocusRing}`;

export function Tabs({ label, value, onValueChange, tabs }: TabsProps) {
  return (
    <TabsPrimitive.Root value={value} onValueChange={onValueChange} className="min-w-0 text-body">
      <TabsPrimitive.List
        aria-label={label}
        className="flex h-titlebar [scrollbar-width:none] overflow-x-auto border-b border-border bg-panel"
      >
        {tabs.map((tab) => (
          <TabsPrimitive.Trigger
            key={tab.value}
            value={tab.value}
            title={tab.label}
            className={trigger}
          >
            <span className="truncate">{tab.label}</span>
            {tab.state ? <Dot {...states[tab.state]} /> : null}
          </TabsPrimitive.Trigger>
        ))}
      </TabsPrimitive.List>
      {/* Every tab has its panel element, so no tab points at a missing one. */}
      {tabs.map((tab) => (
        <TabsPrimitive.Content key={tab.value} value={tab.value} className={focusRing}>
          {tab.panel}
        </TabsPrimitive.Content>
      ))}
    </TabsPrimitive.Root>
  );
}
