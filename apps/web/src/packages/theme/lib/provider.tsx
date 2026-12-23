import { createContext, type ReactNode, useContext, useLayoutEffect, useState } from "react";
import { readStoredTheme, storeTheme } from "./storage.ts";
import { THEME_ATTRIBUTE, THEMES, type Theme, type ThemeId } from "./themes.ts";

type ThemeState = {
  theme: ThemeId;
  setTheme: (id: ThemeId) => void;
  themes: readonly Theme[];
};

const ThemeContext = createContext<ThemeState | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setActive] = useState(readStoredTheme);

  useLayoutEffect(() => {
    document.documentElement.setAttribute(THEME_ATTRIBUTE, theme);
  }, [theme]);

  function setTheme(id: ThemeId) {
    setActive(id);
    storeTheme(id);
  }

  return <ThemeContext value={{ theme, setTheme, themes: THEMES }}>{children}</ThemeContext>;
}

export function useTheme(): ThemeState {
  const state = useContext(ThemeContext);
  if (!state) throw new Error("useTheme needs a ThemeProvider above it");
  return state;
}
