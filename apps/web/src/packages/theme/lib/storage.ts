import { DEFAULT_THEME, STORAGE_KEY, THEMES, type ThemeId } from "./themes.ts";

/** The stored choice, or the default when there is none, it is unknown or storage is blocked. */
export function readStoredTheme(): ThemeId {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return THEMES.find((theme) => theme.id === stored)?.id ?? DEFAULT_THEME;
  } catch (error) {
    console.warn("Could not read the stored theme.", error);
    return DEFAULT_THEME;
  }
}

export function storeTheme(id: ThemeId): void {
  try {
    localStorage.setItem(STORAGE_KEY, id);
  } catch (error) {
    console.warn("Could not store the theme. It lasts until the page closes.", error);
  }
}
