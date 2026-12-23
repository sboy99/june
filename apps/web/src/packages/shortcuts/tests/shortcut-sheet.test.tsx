import { cleanup, render, renderHook, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { ShortcutSheet, useShortcut } from "../index.ts";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function onPlatform(platform: string) {
  vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
}

function rows(): string[] {
  const sheet = screen.getByRole("table", { name: "Keyboard shortcuts" });
  return within(sheet)
    .queryAllByRole("row")
    .map((row) => row.textContent);
}

test.each([
  ["MacIntel", ["Toggle routes⌘B", "Toggle field report⌘⌥B", "Visualize next send⌘⇧V"]],
  [
    "Win32",
    ["Toggle routesCtrl+B", "Toggle field reportCtrl+Alt+B", "Visualize next sendCtrl+Shift+V"],
  ],
])("lists every registered combo as %s writes it", (platform, expected) => {
  onPlatform(platform);
  renderHook(() => {
    useShortcut("mod+b", vi.fn(), { description: "Toggle routes" });
    useShortcut("mod+alt+b", vi.fn(), { description: "Toggle field report" });
    useShortcut("mod+shift+v", vi.fn(), { description: "Visualize next send" });
  });

  render(<ShortcutSheet />);

  expect(rows()).toEqual(expected);
});

test("lists a combo without a description", () => {
  onPlatform("Win32");
  renderHook(() => useShortcut("mod+m", vi.fn()));

  render(<ShortcutSheet />);

  expect(rows()).toEqual(["Ctrl+M"]);
});

test("follows registrations made and removed while it is open", () => {
  onPlatform("Win32");
  render(<ShortcutSheet />);

  const hook = renderHook(() => useShortcut("mod+r", vi.fn(), { description: "route.plan" }));
  expect(rows()).toEqual(["route.planCtrl+R"]);

  hook.unmount();
  expect(rows()).toEqual([]);
});

test("lists a combo registered twice once, as the newest one describes it", () => {
  onPlatform("Win32");
  vi.spyOn(console, "warn").mockImplementation(() => {});
  renderHook(() => useShortcut("mod+n", vi.fn(), { description: "Count the noise" }));
  renderHook(() => useShortcut("mod+n", vi.fn(), { description: "New thread" }));

  render(<ShortcutSheet />);

  expect(rows()).toEqual(["New threadCtrl+N"]);
});

test("shows a changed description without making its registration the newest", () => {
  onPlatform("Win32");
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const older = renderHook(({ description }) => useShortcut("mod+n", vi.fn(), { description }), {
    initialProps: { description: "Count the noise" },
  });
  renderHook(() => useShortcut("mod+n", vi.fn(), { description: "New thread" }));
  render(<ShortcutSheet />);

  older.rerender({ description: "Count it again" });

  expect(rows()).toEqual(["New threadCtrl+N"]);
});
