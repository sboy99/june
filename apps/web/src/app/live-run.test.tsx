import { QueryClient } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { deferForgets } from "../packages/api/deferred.ts";
import { createFakeClient, type FakeClientOptions } from "../packages/api/fake.ts";
import { ApiProvider } from "../packages/api/react.ts";
import { ThemeProvider } from "../packages/theme/index.ts";
import { App } from "./App.tsx";

/** How soon after its event a step has to be on screen. */
const DRAWN_WITHIN_MS = 200;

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

/** A clock that moves only when told: each tick ends the sleep waiting longest. */
function handClock() {
  let now = Date.parse("2026-01-02T12:00:00.000Z");
  let sleepers: readonly (() => void)[] = [];
  return {
    now: () => now,
    sleep: (ms: number) =>
      new Promise<void>((resolve) => {
        sleepers = [
          ...sleepers,
          () => {
            now += ms;
            resolve();
          },
        ];
      }),
    waiting: () => sleepers.length > 0,
    tick: () =>
      act(async () => {
        const [next, ...rest] = sleepers;
        sleepers = rest;
        next?.();
      }),
  };
}

/** Opens the app on an empty thread and sends a message with "Visualize next send" on. */
async function sendAndVisualize(options: FakeClientOptions = {}) {
  const clock = handClock();
  const seed = { threads: [{ id: "gate", title: "East gate" }] };
  const client = deferForgets(createFakeClient({ seed, clock, ...options }));
  window.history.replaceState(null, "", "/#chat");
  render(
    <ApiProvider client={client} queryClient={new QueryClient()}>
      <ThemeProvider>
        <App />
      </ThemeProvider>
    </ApiProvider>,
  );
  await screen.findByRole("tab", { name: /East gate/ });
  const input = await screen.findByRole<HTMLTextAreaElement>("textbox");
  fireEvent.keyDown(input, { key: "Y", code: "KeyY", ctrlKey: true, shiftKey: true });
  await screen.findByText("Next send opens in Visualize.");
  fireEvent.change(input, { target: { value: "remember the tap is broken" } });
  await act(async () => void fireEvent.keyDown(input, { key: "Enter" }));
  await screen.findByRole("region", { name: "Visualize" });
  return clock;
}

const cards = () => {
  const list = screen.queryByRole("list", { name: "Run steps" });
  return list ? within(list).getAllByRole("button") : [];
};

/** Each card's state, in the diagram's order. */
const states = () =>
  cards().map((card) => {
    const text = card.textContent ?? "";
    if (text.includes("waiting")) return "pending";
    if (text.includes("running…")) return "running";
    return text.includes("failed") ? "fail" : "done";
  });

const drawn = (expected: readonly string[]) =>
  waitFor(() => expect(states()).toEqual(expected), { timeout: DRAWN_WITHIN_MS, interval: 5 });

/** The states of `count` steps of which `done` have ended and the next is under way. */
const progress = (done: number, count: number) =>
  Array.from({ length: count }, (_, i) => (i < done ? "done" : i === done ? "running" : "pending"));

test("fills Visualize in live after a next send, each step within 200 ms of its event", async () => {
  const clock = await sendAndVisualize();
  expect(screen.queryByRole("region", { name: "Chat" })).toBeNull();
  await waitFor(() => expect(cards()).toHaveLength(8));

  // Input, context, plan, tool, answer, state write and Gate 4 each take one sleep.
  for (let done = 0; done < 7; done += 1) {
    await drawn(progress(done, 8));
    await clock.tick();
  }
  await drawn(progress(7, 8));

  // The reply takes one sleep for each piece of it.
  while (clock.waiting()) await clock.tick();
  await drawn(Array(8).fill("done"));
});

test("reads the trace again when the Turn ends, dropping the steps it never reached", async () => {
  const clock = await sendAndVisualize({
    faults: { turnError: { code: "model_unavailable", message: "The model is off the air." } },
  });
  await waitFor(() => expect(cards().length).toBeGreaterThan(3));

  while (clock.waiting()) await clock.tick();

  await waitFor(() => expect(states()).toEqual(["done", "done", "fail"]));
});
