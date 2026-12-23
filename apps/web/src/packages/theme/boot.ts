import { DEFAULT_THEME, STORAGE_KEY, THEME_ATTRIBUTE, THEMES } from "./lib/themes.ts";

const ids = JSON.stringify(THEMES.map((theme) => theme.id));

/**
 * The source of the inline script that sets the theme before first paint. The build puts it in
 * index.html, where it runs before the bundle loads, so it is plain self-contained JavaScript.
 */
export const themeBootScript = `(function () {
  var ids = ${ids};
  var stored = null;
  try {
    stored = localStorage.getItem(${JSON.stringify(STORAGE_KEY)});
  } catch (error) {
    console.warn("Could not read the stored theme.", error);
  }
  var theme = ids.indexOf(stored) < 0 ? ${JSON.stringify(DEFAULT_THEME)} : stored;
  document.documentElement.setAttribute(${JSON.stringify(THEME_ATTRIBUTE)}, theme);
})();`;
