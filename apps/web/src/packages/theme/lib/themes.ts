import { themes } from "@june/tokens/names";

export type ThemeId = (typeof themes)[number]["id"];
export type ThemeKind = "dark" | "light";

export type Theme = {
  id: ThemeId;
  name: string;
  kind: ThemeKind;
  /** Background, chrome and accent, for drawing a theme that is not the active one. */
  swatches: Readonly<Record<"bg" | "chrome" | "accent", string>>;
};

/** tokens.json does not record the kind. A new theme fails the type check until it is listed. */
const KINDS: Record<ThemeId, ThemeKind> = {
  "modest-dark": "dark",
  "one-dark": "dark",
  "gruvbox-dark": "dark",
  "one-light": "light",
  "gruvbox-light": "light",
};

export const THEMES: readonly Theme[] = themes.map((theme) => ({
  ...theme,
  kind: KINDS[theme.id],
}));

export const DEFAULT_THEME: ThemeId = "modest-dark";
export const STORAGE_KEY = "june.theme";
export const THEME_ATTRIBUTE = "data-theme";
