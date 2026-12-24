import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { JuneError } from "../../api/errors.ts";
import { renderSchedules, row } from "./load.tsx";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const names = () =>
  within(screen.getByRole("list", { name: "Schedules" }))
    .getAllByRole("heading")
    .map((heading) => heading.textContent);

test("pausing hides the countdown, and resuming brings it back", async () => {
  const { june } = renderSchedules();
  const wind = await row("Wind watch");

  fireEvent.click(wind.getByRole("switch", { name: "Wind watch active" }));

  expect(await wind.findByText("paused")).toBeDefined();
  expect(wind.queryByRole("timer")).toBeNull();
  expect((await june.schedules.list())[0]?.status).toBe("paused");

  fireEvent.click(wind.getByRole("switch", { name: "Wind watch active" }));

  expect(await wind.findByRole("timer")).toBeDefined();
});

test("says why a schedule could not be resumed", async () => {
  renderSchedules({
    client: (fake) => ({
      ...fake,
      schedules: {
        ...fake.schedules,
        update: () => Promise.reject(new JuneError("validation", "20 are active already.")),
      },
    }),
  });
  const compact = await row("Memory compact");

  fireEvent.click(compact.getByRole("switch", { name: "Memory compact active" }));

  expect((await screen.findByRole("alert")).textContent).toBe("20 are active already.");
});

test("asks before deleting, and keeps the schedule when told to leave it", async () => {
  renderSchedules();
  const wind = await row("Wind watch");

  fireEvent.click(wind.getByRole("button", { name: "Delete Wind watch" }));
  const dialog = within(screen.getByRole("dialog", { name: "Delete Wind watch?" }));
  expect(dialog.getByText(/Past runs stay in the log/)).toBeDefined();
  fireEvent.click(dialog.getByRole("button", { name: "Leave it" }));

  expect(screen.queryByRole("dialog")).toBeNull();
  expect(names()).toEqual(["Wind watch", "Radio scan", "Memory compact"]);
});

test("deletes a schedule once confirmed", async () => {
  renderSchedules();
  const wind = await row("Wind watch");

  fireEvent.click(wind.getByRole("button", { name: "Delete Wind watch" }));
  await act(async () => {
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete" }));
  });

  await waitFor(() => expect(names()).toEqual(["Radio scan", "Memory compact"]));
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("keeps Run now off until the run it asked for shows", async () => {
  const runNow = vi.fn(() => Promise.resolve());
  renderSchedules({ client: (fake) => ({ ...fake, schedules: { ...fake.schedules, runNow } }) });
  const wind = await row("Wind watch");
  await wind.findByText("last ok");

  await act(async () => {
    fireEvent.click(wind.getByRole("button", { name: "Run now: Wind watch" }));
    // The request is answered, and the runs read again, without a Run to show.
    await vi.advanceTimersByTimeAsync(100);
  });

  const waiting = wind.getByRole<HTMLButtonElement>("button", { name: "Running…: Wind watch" });
  expect(waiting.disabled).toBe(true);
  fireEvent.click(waiting);
  expect(runNow).toHaveBeenCalledTimes(1);

  // A worker that is not there queues no Run: the button comes back.
  await act(() => vi.advanceTimersByTimeAsync(31_000));
  expect(
    wind.getByRole<HTMLButtonElement>("button", { name: "Run now: Wind watch" }).disabled,
  ).toBe(false);
});
