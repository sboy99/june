// Generated from docs/design-system/tokens.json by packages/tokens. Do not edit.

export const colorTokens = [
  "bg",
  "chrome",
  "panel",
  "border",
  "border-variant",
  "selection",
  "toggle",
  "text",
  "text-muted",
  "text-subtle",
  "text-disabled",
  "traffic",
  "accent",
  "accent-strong",
  "on-accent",
  "green",
  "yellow",
  "red",
  "orange",
  "warn-bg",
  "warn-text",
  "warn-subtle",
  "error-bg",
  "error-text",
  "error-subtle",
  "danger-bg",
  "scrim",
  "diagram-bg",
] as const;

export const shadowTokens = ["shadow-popover", "shadow-overlay"] as const;

export const spacingTokens = [
  "space-0p5",
  "space-1",
  "space-1p5",
  "space-2",
  "space-2p5",
  "space-3",
  "space-4",
  "space-6",
  "space-8",
] as const;

export const radiusTokens = ["radius-sm", "radius-md", "radius-lg", "radius-full"] as const;

export const sizeTokens = [
  "size-titlebar",
  "size-statusbar",
  "size-control",
  "size-dot",
  "size-sidebar-left",
  "size-sidebar-right",
  "size-tab-max",
  "size-chat-max",
  "size-label-col",
  "size-trace-card",
  "size-trace-name",
  "size-inspector",
] as const;

export const breakpointTokens = ["bp-wide", "bp-medium", "bp-phone"] as const;

export const breakpoints = {
  "bp-wide": "1100px",
  "bp-medium": "820px",
  "bp-phone": "600px",
} as const;

export const themes = [
  {
    id: "modest-dark",
    name: "Modest Dark",
    swatches: { bg: "#1c1c1e", chrome: "#2a2a2c", accent: "#8fa6c4" },
  },
  {
    id: "one-dark",
    name: "One Dark",
    swatches: { bg: "#282c33", chrome: "#3b414d", accent: "#74ade8" },
  },
  {
    id: "gruvbox-dark",
    name: "Gruvbox Dark",
    swatches: { bg: "#282828", chrome: "#3c3836", accent: "#83a598" },
  },
  {
    id: "one-light",
    name: "One Light",
    swatches: { bg: "#fafafa", chrome: "#dcdcdd", accent: "#3e5fd6" },
  },
  {
    id: "gruvbox-light",
    name: "Gruvbox Light",
    swatches: { bg: "#fbf1c7", chrome: "#ebdbb2", accent: "#076678" },
  },
] as const;
