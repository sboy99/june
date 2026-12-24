import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { renderSchedules, row, seed } from "./load.tsx";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const at = (minute: number) => `2026-01-02T11:${String(minute).padStart(2, "0")}:00.000Z`;

const seeded = {
  ...seed,
  runs: [
    { id: "ok", scheduleId: "wind", status: "succeeded", startedAt: at(0) },
    {
      id: "fail",
      scheduleId: "radio",
      status: "failed",
      error: "No signal on 104.7.",
      startedAt: at(10),
    },
    {
      id: "denied",
      scheduleId: "compact",
      status: "denied",
      error: "Wanted to delete.",
      startedAt: at(20),
    },
    { id: "running", scheduleId: "gone", status: "running", startedAt: at(30) },
  ],
} as const;

/** Each run as its schedule, status, duration and note: the time depends on the zone. */
const runs = () =>
  within(screen.getByRole("list", { name: "Recent runs" }))
    .getAllByRole("listitem")
    .map((item) => Array.from(item.children, (part) => part.textContent).slice(1));

test("lists runs newest first, with status, duration and note", async () => {
  renderSchedules({ seeded });
  await row("Wind watch");

  await waitFor(() =>
    expect(runs()).toEqual([
      ["deleted", "running", "…", ""],
      ["Memory compact", "denied", "0.0s", "Wanted to delete."],
      ["Radio scan", "fail", "0.0s", "No signal on 104.7."],
      ["Wind watch", "ok", "0.0s", ""],
    ]),
  );
});

test.each([
  ["ok", ["Wind watch"]],
  ["fail", ["Radio scan"]],
  ["denied", ["Memory compact"]],
  ["running", ["deleted"]],
  ["all", ["deleted", "Memory compact", "Radio scan", "Wind watch"]],
])("filters the log to %s", async (filter, shown) => {
  renderSchedules({ seeded });
  await row("Wind watch");
  const filters = within(screen.getByRole("group", { name: "Status" }));

  fireEvent.click(filters.getByRole("button", { name: filter }));

  expect(filters.getByRole("button", { name: filter }).getAttribute("aria-pressed")).toBe("true");
  await waitFor(() => expect(runs().map(([name]) => name)).toEqual(shown));
});

test("says when no run has the status asked for", async () => {
  renderSchedules();
  await row("Wind watch");

  fireEvent.click(screen.getByRole("button", { name: "denied" }));

  expect(await screen.findByText("No denied runs.")).toBeDefined();
});

test("says when nothing has run", async () => {
  renderSchedules({ seeded: { ...seed, runs: [] } });

  expect(await screen.findByText("No runs yet.")).toBeDefined();
});

test("follows a run as it starts and ends", async () => {
  const { june } = renderSchedules({ seeded: { ...seed, runs: [] } });
  const wind = await row("Wind watch");
  await screen.findByText("No runs yet.");
  const [schedule] = await june.schedules.list();

  if (schedule) await june.schedules.runNow(schedule.id);

  expect(await wind.findByText("last running")).toBeDefined();
  await act(() => vi.advanceTimersByTimeAsync(3000));
  expect(await wind.findByText("last ok")).toBeDefined();
  expect(runs().map(([name, status]) => [name, status])).toEqual([["Wind watch", "ok"]]);
});
