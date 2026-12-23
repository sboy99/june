import { Tabs as TabsPrimitive } from "radix-ui";
import type { ReactNode } from "react";
import { Dot, type DotTone } from "./dot.tsx";
import { focusRing } from "./recipes.ts";

export type TabItem = {
  readonly value: string;
  /** Truncated at the tab's widest, and shown in full as the tooltip. */
  readonly label: string;
  /** A state dot after the label. Its tone is also read out as part of the tab's name. */
  readonly dot?: DotTone;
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
const trigger = `flex max-w-tab-max shrink-0 cursor-pointer items-center gap-1.5 border-r border-border px-3 text-muted data-[state=active]:bg-bg data-[state=active]:text-text ${focusRing} focus-visible:-outline-offset-2`;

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
            {tab.dot ? <Dot tone={tab.dot} label={tab.dot} /> : null}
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
