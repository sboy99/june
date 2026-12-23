import { themes } from "@june/tokens/names";
import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach, describe } from "vitest";

/** Runs a suite once under each of the five themes, set on the root as the app sets it. */
export function inEveryTheme(suite: () => void): void {
  describe.each(themes.map(({ id }) => id))("%s", (theme) => {
    beforeEach(() => {
      document.documentElement.dataset.theme = theme;
    });
    afterEach(() => {
      cleanup();
      delete document.documentElement.dataset.theme;
    });
    suite();
  });
}
