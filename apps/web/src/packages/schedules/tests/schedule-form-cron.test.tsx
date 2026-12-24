import { nextFireAfter, planCron } from "@june/contracts/cron";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { renderSchedules, row } from "./load.tsx";

// The real rules, counted: a rare cron is costly enough that typing elsewhere must not re-read it.
vi.mock("@june/contracts/cron", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@june/contracts/cron")>();
  return {
    ...actual,
    planCron: vi.fn(actual.planCron),
    nextFireAfter: vi.fn(actual.nextFireAfter),
  };
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

test("reads the cron again only when the cron changes, not when other fields are typed in", async () => {
  renderSchedules();
  await row("Wind watch");
  fireEvent.click(screen.getByRole("button", { name: "New schedule" }));
  const form = within(screen.getByRole("form"));
  await form.findByRole("option", { name: "East gate" });
  const type = (label: string, value: string) =>
    fireEvent.change(form.getByLabelText(label), { target: { value } });
  type("When (cron: minute hour day month weekday)", "0 0 29 2 *");
  vi.mocked(planCron).mockClear();
  vi.mocked(nextFireAfter).mockClear();

  type("Name", "North road");
  type("Name", "North roads");
  type("What June does", "Look.");

  expect(planCron).not.toHaveBeenCalled();
  expect(nextFireAfter).not.toHaveBeenCalled();
  type("When (cron: minute hour day month weekday)", "0 9 * * *");
  expect(planCron).toHaveBeenCalled();
});
