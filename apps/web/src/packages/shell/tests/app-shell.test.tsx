import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { stubViewport } from "./media.ts";
import { loadShell } from "./render.tsx";

beforeEach(() => {
  stubViewport(1440);
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

test("puts every slot in the frame, with each sidebar under its own title", async () => {
  await loadShell();

  for (const text of [
    "june",
    "/ crumb",
    "gear slot",
    "tabs slot",
    "switch slot",
    "view slot",
    "status left",
    "status right",
  ]) {
    expect(screen.getByText(text)).toBeTruthy();
  }
  expect(screen.getByRole("navigation", { name: "Routes" }).textContent).toContain("left slot");
  expect(screen.getByRole("complementary", { name: "Field report" }).textContent).toContain(
    "right slot",
  );
});

const routes = () => screen.queryByRole("navigation", { name: "Routes" });
const report = () => screen.queryByRole("complementary", { name: "Field report" });
const button = (name: string) => screen.getByRole("button", { name });
const pressed = (name: string) => button(name).getAttribute("aria-pressed");

test("closes each sidebar with its ×, and its status bar toggle brings it back", async () => {
  await loadShell();

  fireEvent.click(button("Close routes panel"));

  expect(routes()).toBeNull();
  expect(report()).not.toBeNull();
  expect(pressed("Toggle routes panel")).toBe("false");

  fireEvent.click(button("Toggle routes panel"));
  expect(routes()).not.toBeNull();
  expect(pressed("Toggle routes panel")).toBe("true");

  fireEvent.click(button("Close field report panel"));
  expect(report()).toBeNull();
  expect(routes()).not.toBeNull();

  fireEvent.click(button("Toggle field report panel"));
  expect(report()).not.toBeNull();
});

test.each([
  [1440, true, true],
  [1100, true, true],
  [1099, true, false],
  [820, true, false],
  [819, false, false],
])("on first load at %ipx: left open %s, right open %s", async (width, left, right) => {
  stubViewport(width);

  await loadShell();

  expect(routes() !== null).toBe(left);
  expect(report() !== null).toBe(right);
});

const overlays = (panel: HTMLElement | null) => panel?.getAttribute("data-mode") === "overlay";
const shadowed = (panel: HTMLElement | null) => panel?.className.includes("shadow-overlay");

test("lays each sidebar over the content below its own width, as the window resizes", async () => {
  const viewport = stubViewport(1440);
  await loadShell();
  expect([overlays(routes()), overlays(report())]).toEqual([false, false]);

  viewport.resize(1099);
  expect([overlays(routes()), overlays(report())]).toEqual([false, true]);
  expect([shadowed(routes()), shadowed(report())]).toEqual([false, false]);

  viewport.resize(819);
  // Only the left sidebar casts a shadow. Below this width the two are open one at a time.
  expect([overlays(routes()), shadowed(routes())]).toEqual([true, true]);
  fireEvent.click(button("Toggle field report panel"));
  expect([overlays(report()), shadowed(report())]).toEqual([true, false]);
});

test.each([
  ["Ctrl+B", { key: "b", code: "KeyB", ctrlKey: true }, routes],
  ["Ctrl+Alt+B", { key: "b", code: "KeyB", ctrlKey: true, altKey: true }, report],
])("%s closes and reopens its sidebar, even while typing", async (_name, keys, panel) => {
  await loadShell();
  const input = screen.getByRole("textbox", { name: "Message" });

  fireEvent.keyDown(input, keys);
  expect(panel()).toBeNull();

  fireEvent.keyDown(input, keys);
  expect(panel()).not.toBeNull();
});

test("shows each shortcut beside its sidebar's title", async () => {
  await loadShell();

  expect(routes()?.textContent).toContain("Ctrl+B");
  expect(report()?.textContent).toContain("Ctrl+Alt+B");
});

test("leaves the sidebars open on Escape", async () => {
  stubViewport(760);
  await loadShell();
  fireEvent.click(button("Toggle routes panel"));

  fireEvent.keyDown(document.body, { key: "Escape" });

  expect(routes()).not.toBeNull();
});

test("opens a toggled side the way it was left, whatever the width", async () => {
  await loadShell();
  fireEvent.click(button("Close routes panel"));
  cleanup();

  await loadShell();
  expect([routes() !== null, report() !== null]).toEqual([false, true]);
});

test("saves only the side that was toggled: the other keeps following the width", async () => {
  await loadShell();
  fireEvent.click(button("Close routes panel"));
  cleanup();

  stubViewport(1000);
  await loadShell();
  expect([routes() !== null, report() !== null]).toEqual([false, false]);
  cleanup();

  stubViewport(1440);
  await loadShell();
  expect([routes() !== null, report() !== null]).toEqual([false, true]);
});

test("below 820 opening one panel closes the other", async () => {
  stubViewport(760);
  await loadShell();

  fireEvent.click(button("Toggle routes panel"));
  fireEvent.click(button("Toggle field report panel"));
  expect([routes() !== null, report() !== null]).toEqual([false, true]);

  fireEvent.click(button("Toggle routes panel"));
  expect([routes() !== null, report() !== null]).toEqual([true, false]);

  fireEvent.click(button("Toggle routes panel"));
  expect([routes() !== null, report() !== null]).toEqual([false, false]);
});

test("shrinking below 820 with both open closes the right panel, without saving that", async () => {
  const viewport = stubViewport(1440);
  await loadShell();

  viewport.resize(819);
  expect([routes() !== null, report() !== null]).toEqual([true, false]);
  cleanup();

  stubViewport(1440);
  await loadShell();
  expect([routes() !== null, report() !== null]).toEqual([true, true]);
});

test("loads with one panel below 820 when both were saved open", async () => {
  localStorage.setItem("june.panels", JSON.stringify({ state: { left: true, right: true } }));
  stubViewport(760);

  await loadShell();

  expect([routes() !== null, report() !== null]).toEqual([true, false]);
});

const focusedName = () => document.activeElement?.getAttribute("aria-label");

test.each([
  ["routes", "Close routes panel"],
  ["field report", "Close field report panel"],
])("closing the %s panel from inside it moves focus to its toggle", async (name, close) => {
  await loadShell();
  button(close).focus();

  fireEvent.click(button(close));

  expect(focusedName()).toBe(`Toggle ${name} panel`);
});

test("moves focus to the toggle when a shortcut closes the panel that holds it", async () => {
  await loadShell();
  button("Close routes panel").focus();

  fireEvent.keyDown(document.activeElement as Element, { key: "b", code: "KeyB", ctrlKey: true });

  expect(focusedName()).toBe("Toggle routes panel");
});

test("leaves focus where it is when the closing panel does not hold it", async () => {
  await loadShell();
  const input = screen.getByRole("textbox", { name: "Message" });
  input.focus();

  fireEvent.keyDown(input, { key: "b", code: "KeyB", ctrlKey: true });

  expect(document.activeElement).toBe(input);
});

test("names each shortcut in its status bar toggle's tooltip", async () => {
  await loadShell();

  expect(button("Toggle routes panel").title).toBe("Toggle routes panel (Ctrl+B)");
  expect(button("Toggle field report panel").title).toBe("Toggle field report panel (Ctrl+Alt+B)");
});

test.each([
  ["not JSON", "{"],
  ["the wrong shape", JSON.stringify({ state: { left: "no", right: 0 }, version: 0 })],
  ["empty", JSON.stringify(null)],
])("starts from the width when what is saved is %s", async (_case, saved) => {
  localStorage.setItem("june.panels", saved);

  await loadShell();

  expect([routes() !== null, report() !== null]).toEqual([true, true]);
});

test("still toggles when storage is blocked", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new Error("blocked");
  });
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("blocked");
  });
  await loadShell();

  fireEvent.click(button("Close routes panel"));

  expect(routes()).toBeNull();
  expect(warn).toHaveBeenCalled();
  vi.restoreAllMocks();
});
