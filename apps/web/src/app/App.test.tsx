import { act, cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ThemeProvider } from "../packages/theme/index.ts";
import { App } from "./App.tsx";

/** jsdom has no `matchMedia`: a wide window, where no panel overlays the content. */
beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
  window.history.replaceState(null, "", "/");
});

const open = (hash: string) => {
  window.history.replaceState(null, "", `/${hash}`);
  return render(
    <ThemeProvider>
      <App />
    </ThemeProvider>,
  );
};

const go = async (hash: string) => {
  await act(async () => {
    const changed = new Promise((resolve) =>
      window.addEventListener("hashchange", resolve, { once: true }),
    );
    window.location.hash = hash;
    await changed;
  });
};

const current = () =>
  within(screen.getByRole("navigation", { name: "View" }))
    .getAllByRole("link")
    .filter((link) => link.getAttribute("aria-current") === "page")
    .map((link) => link.getAttribute("aria-label"));

test.each([
  ["", "Chat"],
  ["#chat", "Chat"],
  ["#visualize", "Visualize"],
  ["#schedules", "Schedules"],
  ["#memory", "Memory"],
])("opens %j on the %s view", (hash, name) => {
  open(hash);

  expect(screen.getByRole("region", { name })).toBeDefined();
  expect(current()).toEqual([name]);
  expect(screen.getByRole("banner").textContent).toContain(`/ ${name.toLowerCase()}`);
});

test("sends an unknown address to #chat", () => {
  open("#nowhere");

  expect(screen.getByRole("region", { name: "Chat" })).toBeDefined();
  expect(window.location.hash).toBe("#chat");
});

test("follows the address as it changes", async () => {
  open("#chat");

  await go("#memory");

  expect(screen.getByRole("region", { name: "Memory" })).toBeDefined();
  expect(current()).toEqual(["Memory"]);
});

test("links each view switch item to the view's address", () => {
  open("");

  const links = within(screen.getByRole("navigation", { name: "View" })).getAllByRole("link");
  expect(links.map((link) => link.getAttribute("href"))).toEqual([
    "#chat",
    "#visualize",
    "#schedules",
    "#memory",
  ]);
});

test("puts the settings gear in the title bar and the model in the status bar", () => {
  open("");

  const titleBar = within(screen.getByRole("banner"));
  expect(titleBar.getByRole("button", { name: "Settings" })).toBeDefined();
  const statusBar = within(screen.getByRole("contentinfo"));
  expect(statusBar.getByRole("button", { name: "Model: claude-sonnet-5-5" })).toBeDefined();
});
