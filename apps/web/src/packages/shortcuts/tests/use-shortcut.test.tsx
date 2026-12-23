import { cleanup, fireEvent, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { useShortcut } from "../index.ts";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function onPlatform(platform: string) {
  vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
}

function press(init: KeyboardEventInit, target: Element = document.body) {
  return fireEvent.keyDown(target, init);
}

describe("mod", () => {
  test("is Cmd on a Mac, not Ctrl", () => {
    onPlatform("MacIntel");
    const handler = vi.fn();
    renderHook(() => useShortcut("mod+b", handler));

    press({ key: "b", code: "KeyB", ctrlKey: true });
    expect(handler).not.toHaveBeenCalled();

    press({ key: "b", code: "KeyB", metaKey: true });
    expect(handler).toHaveBeenCalledTimes(1);
  });

  test.each(["Win32", "Linux x86_64"])("is Ctrl on %s, not the Windows key", (platform) => {
    onPlatform(platform);
    const handler = vi.fn();
    renderHook(() => useShortcut("mod+b", handler));

    press({ key: "b", code: "KeyB", metaKey: true });
    expect(handler).not.toHaveBeenCalled();

    press({ key: "b", code: "KeyB", ctrlKey: true });
    expect(handler).toHaveBeenCalledTimes(1);
  });
});

describe("matching", () => {
  test("Option rewrites the typed character on a Mac, so mod+alt+b still matches", () => {
    onPlatform("MacIntel");
    const handler = vi.fn();
    renderHook(() => useShortcut("mod+alt+b", handler));

    press({ key: "∫", code: "KeyB", metaKey: true, altKey: true });

    expect(handler).toHaveBeenCalledTimes(1);
  });

  test("follows the layout's letter, not the physical key", () => {
    onPlatform("Win32");
    const handler = vi.fn();
    renderHook(() => useShortcut("mod+a", handler));

    press({ key: "a", code: "KeyQ", ctrlKey: true });
    press({ key: "q", code: "KeyA", ctrlKey: true });

    expect(handler).toHaveBeenCalledTimes(1);
  });

  test("needs exactly the combo's modifiers", () => {
    onPlatform("MacIntel");
    const plain = vi.fn();
    const shifted = vi.fn();
    renderHook(() => useShortcut("mod+v", plain));
    renderHook(() => useShortcut("mod+shift+v", shifted));

    press({ key: "V", code: "KeyV", metaKey: true, shiftKey: true });

    expect(shifted).toHaveBeenCalledTimes(1);
    expect(plain).not.toHaveBeenCalled();
  });

  test("replaces the browser's own action only when it fires", () => {
    onPlatform("Win32");
    renderHook(() => useShortcut("mod+b", vi.fn()));

    expect(press({ key: "b", code: "KeyB", ctrlKey: true })).toBe(false);
    expect(press({ key: "k", code: "KeyK", ctrlKey: true })).toBe(true);
  });

  test("fires once for a held key", () => {
    onPlatform("Win32");
    const handler = vi.fn();
    renderHook(() => useShortcut("mod+b", handler));

    press({ key: "b", code: "KeyB", ctrlKey: true });
    press({ key: "b", code: "KeyB", ctrlKey: true, repeat: true });

    expect(handler).toHaveBeenCalledTimes(1);
  });

  test("rejects a combo with an unknown modifier", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});

    expect(() => renderHook(() => useShortcut("cmd+b", vi.fn()))).toThrow("cmd+b");
  });

  test("calls the latest handler and stops after unmount", () => {
    onPlatform("Win32");
    const first = vi.fn();
    const second = vi.fn();
    const hook = renderHook(({ handler }) => useShortcut("mod+b", handler), {
      initialProps: { handler: first },
    });

    hook.rerender({ handler: second });
    press({ key: "b", code: "KeyB", ctrlKey: true });
    hook.unmount();
    press({ key: "b", code: "KeyB", ctrlKey: true });

    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });
});

describe("editable targets", () => {
  function mount(html: string): Element {
    document.body.innerHTML = html;
    return document.querySelector("[data-target]") as Element;
  }

  afterEach(() => {
    document.body.innerHTML = "";
  });

  test.each([
    "<textarea data-target></textarea>",
    "<input data-target>",
    '<input type="search" data-target>',
    "<select data-target></select>",
    '<div contenteditable="true"><span data-target>x</span></div>',
    '<div contenteditable="" data-target></div>',
  ])("does not fire from %s", (html) => {
    const handler = vi.fn();
    renderHook(() => useShortcut("n", handler));

    const notPrevented = press({ key: "n", code: "KeyN" }, mount(html));

    expect(handler).not.toHaveBeenCalled();
    expect(notPrevented).toBe(true);
  });

  test.each([
    "<button data-target></button>",
    '<input type="checkbox" data-target>',
    '<div contenteditable="false" data-target></div>',
  ])("fires from %s", (html) => {
    const handler = vi.fn();
    renderHook(() => useShortcut("n", handler));

    press({ key: "n", code: "KeyN" }, mount(html));

    expect(handler).toHaveBeenCalledTimes(1);
  });

  test("fires from a textarea when allowInInputs is set", () => {
    const handler = vi.fn();
    renderHook(() => useShortcut("n", handler, { allowInInputs: true }));

    press({ key: "n", code: "KeyN" }, mount("<textarea data-target></textarea>"));

    expect(handler).toHaveBeenCalledTimes(1);
  });
});

describe("duplicate registration", () => {
  function silenceWarnings() {
    return vi.spyOn(console, "warn").mockImplementation(() => {});
  }

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  test("warns in development, however the combo is written", () => {
    const warn = silenceWarnings();

    renderHook(() => useShortcut("mod+alt+b", vi.fn()));
    renderHook(() => useShortcut("alt+MOD+B", vi.fn()));

    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("alt+MOD+B"));
  });

  test("stays quiet outside development", () => {
    vi.stubEnv("DEV", false);
    const warn = silenceWarnings();

    renderHook(() => useShortcut("mod+b", vi.fn()));
    renderHook(() => useShortcut("mod+b", vi.fn()));

    expect(warn).not.toHaveBeenCalled();
  });

  test("does not warn on a re-render, a StrictMode remount or a reuse after unmount", () => {
    const warn = silenceWarnings();

    const hook = renderHook(() => useShortcut("mod+b", vi.fn()), { reactStrictMode: true });
    hook.rerender();
    hook.unmount();
    renderHook(() => useShortcut("mod+b", vi.fn()), { reactStrictMode: true });

    expect(warn).not.toHaveBeenCalled();
  });

  test("runs only the newest handler, and the older one again once it unmounts", () => {
    onPlatform("Win32");
    silenceWarnings();
    const older = vi.fn();
    const newer = vi.fn();
    renderHook(() => useShortcut("mod+b", older));
    const second = renderHook(() => useShortcut("mod+b", newer));

    press({ key: "b", code: "KeyB", ctrlKey: true });
    expect(newer).toHaveBeenCalledTimes(1);
    expect(older).not.toHaveBeenCalled();

    second.unmount();
    press({ key: "b", code: "KeyB", ctrlKey: true });
    expect(older).toHaveBeenCalledTimes(1);
  });
});
