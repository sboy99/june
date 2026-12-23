import { cleanup, render } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { themeBootScript } from "../boot.ts";
import { THEMES, ThemeProvider } from "../index.ts";

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  document.documentElement.removeAttribute("data-theme");
});

/** Runs the script as the browser does: plain source, with nothing from the bundle in scope. */
function boot(): string | null {
  new Function(themeBootScript)();
  return document.documentElement.getAttribute("data-theme");
}

test("sets Modest Dark when nothing is stored", () => {
  expect(boot()).toBe("modest-dark");
});

test.each(THEMES.map((theme) => theme.id))("sets the stored theme %s", (id) => {
  localStorage.setItem("june.theme", id);

  expect(boot()).toBe(id);
});

test("sets Modest Dark when the stored id is unknown", () => {
  localStorage.setItem("june.theme", "solarized");

  expect(boot()).toBe("modest-dark");
});

test("sets Modest Dark when storage is unavailable", () => {
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new DOMException("blocked", "SecurityError");
  });

  expect(boot()).toBe("modest-dark");
});

/** What the app settles on once it has loaded, from the same storage. */
function provided(): string | null {
  document.documentElement.removeAttribute("data-theme");
  render(createElement(ThemeProvider, null));
  cleanup();
  return document.documentElement.getAttribute("data-theme");
}

// The script cannot import the app's code, so nothing but this keeps the two rules the same.
test.each([...THEMES.map((theme) => theme.id), "solarized", "", "MODEST-DARK", null])(
  "the script and the app agree when %j is stored",
  (stored) => {
    if (stored !== null) localStorage.setItem("june.theme", stored);

    expect(boot()).toBe(provided());
  },
);
