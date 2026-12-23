import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { THEMES, ThemeProvider, useTheme } from "../index.ts";

afterEach(() => {
  cleanup();
  localStorage.clear();
  document.documentElement.removeAttribute("data-theme");
});

function Picker() {
  const { theme, setTheme, themes } = useTheme();
  return (
    <>
      <output>{theme}</output>
      {themes.map(({ id, name }) => (
        <button key={id} type="button" onClick={() => setTheme(id)}>
          {name}
        </button>
      ))}
    </>
  );
}

function openApp() {
  render(
    <ThemeProvider>
      <Picker />
    </ThemeProvider>,
  );
}

function expectActive(id: string) {
  expect(screen.getByRole("status").textContent).toBe(id);
  expect(document.documentElement.getAttribute("data-theme")).toBe(id);
}

test("opens in Modest Dark", () => {
  openApp();

  expectActive("modest-dark");
});

test("switches to each theme at once", () => {
  openApp();

  for (const { id, name } of [...THEMES].reverse()) {
    fireEvent.click(screen.getByRole("button", { name }));
    expectActive(id);
  }
});

test("restores the stored choice on the next visit", () => {
  openApp();
  fireEvent.click(screen.getByRole("button", { name: "Gruvbox Light" }));
  cleanup();
  document.documentElement.removeAttribute("data-theme");

  openApp();

  expectActive("gruvbox-light");
});

test("falls back to Modest Dark when the stored id is unknown", () => {
  localStorage.setItem("june.theme", "solarized");

  openApp();

  expectActive("modest-dark");
});

test("keeps working when storage is unavailable", () => {
  const blocked = () => {
    throw new DOMException("blocked", "SecurityError");
  };
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(blocked);
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(blocked);
  openApp();
  expectActive("modest-dark");

  fireEvent.click(screen.getByRole("button", { name: "One Light" }));

  expectActive("one-light");
  vi.restoreAllMocks();
});

test("lists the five themes with a kind and three swatch colours each", () => {
  expect(THEMES.map(({ id, name, kind }) => [id, name, kind])).toEqual([
    ["modest-dark", "Modest Dark", "dark"],
    ["one-dark", "One Dark", "dark"],
    ["gruvbox-dark", "Gruvbox Dark", "dark"],
    ["one-light", "One Light", "light"],
    ["gruvbox-light", "Gruvbox Light", "light"],
  ]);
  expect(THEMES[0]?.swatches).toEqual({ bg: "#1c1c1e", chrome: "#2a2a2c", accent: "#8fa6c4" });
  for (const { swatches } of THEMES) {
    expect(Object.keys(swatches)).toEqual(["bg", "chrome", "accent"]);
  }
});

test("useTheme outside the provider says what is missing", () => {
  expect(() => render(<Picker />)).toThrow("useTheme needs a ThemeProvider above it");
});
