import { act } from "@testing-library/react";
import { vi } from "vitest";

/**
 * jsdom has no `matchMedia`. This one answers `(width < Npx)` for a width the test sets, and tells
 * the listeners when a resize changes the answer.
 */
export function stubViewport(initial: number): { resize(width: number): void } {
  let width = initial;
  const listeners = new Set<() => void>();
  const matches = (query: string) => {
    const limit = /^\(width < (\d+)px\)$/.exec(query)?.[1];
    if (limit === undefined) throw new Error(`Unexpected media query: ${query}`);
    return width < Number(limit);
  };
  vi.stubGlobal("matchMedia", (query: string) => ({
    get matches() {
      return matches(query);
    },
    addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
  }));
  return {
    resize(next) {
      width = next;
      act(() => {
        for (const listener of listeners) listener();
      });
    },
  };
}
