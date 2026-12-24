import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { stubViewport } from "./media.ts";

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

test("tells which panels are open, how each sits, and toggles them", async () => {
  stubViewport(1000);
  vi.resetModules();
  const { usePanels } = await import("../panels.ts");
  const { result } = renderHook(() => usePanels());

  expect(result.current).toMatchObject({
    left: true,
    right: false,
    mode: { left: "docked", right: "overlay" },
  });

  act(() => result.current.toggleRight());
  act(() => result.current.toggleLeft());

  expect(result.current).toMatchObject({ left: false, right: true });
});
