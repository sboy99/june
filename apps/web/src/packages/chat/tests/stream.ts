import type { StreamEvent } from "@june/contracts/stream";
import { act } from "@testing-library/react";
import { vi } from "vitest";

/** A stream the test writes, one `Turn` after another. */
export function manualStream() {
  let queue: StreamEvent[] = [];
  let state: { done: boolean; error?: Error } = { done: false };
  let wake = () => {};

  async function* read(_?: unknown, options: { signal?: AbortSignal } = {}) {
    state = { done: false };
    queue = [];
    // As the client's streams do: an aborted signal ends the reading.
    options.signal?.addEventListener("abort", () => wake());
    while (!options.signal?.aborted) {
      const event = queue.shift();
      if (event) yield event;
      else if (state.error) throw state.error;
      else if (state.done) return;
      else await new Promise<void>((resolve) => (wake = resolve));
    }
  }

  return {
    read,
    push(...events: StreamEvent[]) {
      queue.push(...events);
      wake();
    },
    end() {
      state = { done: true };
      wake();
    },
    fail(error: Error) {
      state = { done: true, error };
      wake();
    },
  };
}

/** Animation frames that come only when the test asks. Unstubbed with the layout. */
export function manualFrames() {
  let callbacks: FrameRequestCallback[] = [];
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    callbacks.push(callback);
    return callbacks.length;
  });
  return {
    /** Runs one frame, and lets what it set off reach the page. */
    next: () =>
      act(async () => {
        const due = callbacks;
        callbacks = [];
        for (const callback of due) callback(performance.now());
        await new Promise((resolve) => setTimeout(resolve, 5));
      }),
  };
}
