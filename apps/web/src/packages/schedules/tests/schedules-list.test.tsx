import { act, cleanup, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { renderSchedules, row } from "./load.tsx";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

test("shows each schedule with its prompt, cron in words, thread and last result", async () => {
  renderSchedules();

  const wind = await row("Wind watch");

  expect(wind.getByText("Check the wind.")).toBeDefined();
  expect(wind.getByText("*/15 * * * *")).toBeDefined();
  expect(await wind.findByText(/every 15 min.*→ East gate/)).toBeDefined();
  expect(await wind.findByText("last ok")).toBeDefined();
  const radio = await row("Radio scan");
  expect(radio.getByText(/weekdays at 18:00/)).toBeDefined();
  expect(await radio.findByText("last fail")).toBeDefined();
  const compact = await row("Memory compact");
  expect(await compact.findByText("no runs yet")).toBeDefined();
});

test("counts down to the next run", async () => {
  renderSchedules();
  const wind = await row("Wind watch");
  expect(wind.getByRole("timer").textContent).toBe("15m");

  await act(() => vi.advanceTimersByTimeAsync(14 * 60_000 + 40_000));

  expect(wind.getByRole("timer").textContent).toBe("20s");
});

test("says when there is nothing scheduled", async () => {
  renderSchedules({ seeded: { threads: [], schedules: [] } });

  expect(await screen.findByText("No schedules. June only works when asked.")).toBeDefined();
});

test("offers to read the list again when it did not load", async () => {
  renderSchedules({
    client: (fake) => ({
      ...fake,
      schedules: { ...fake.schedules, list: () => Promise.reject(new Error("down")) },
    }),
  });

  expect((await screen.findByRole("alert")).textContent).toContain("Schedules didn't load.");
  expect(screen.getByRole("button", { name: "Retry" })).toBeDefined();
});

test("reads an overdue schedule less and less often", async () => {
  const list = vi.fn();
  renderSchedules({
    client: (fake) => ({
      ...fake,
      schedules: {
        ...fake.schedules,
        // A stopped worker leaves the next run in the past.
        list: async () => {
          list();
          const [first] = await fake.schedules.list();
          return first ? [{ ...first, nextRunAt: "2026-01-02T11:59:00.000Z" }] : [];
        },
      },
    }),
  });
  await row("Wind watch");

  await act(() => vi.advanceTimersByTimeAsync(10 * 60_000));

  // Once a second would be 600 reads.
  expect(list.mock.calls.length).toBeGreaterThan(5);
  expect(list.mock.calls.length).toBeLessThan(30);
});
