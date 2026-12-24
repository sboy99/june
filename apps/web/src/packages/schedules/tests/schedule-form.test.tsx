import type { SessionId } from "@june/contracts/ids";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { JuneError } from "../../api/errors.ts";
import { renderSchedules, row, seed } from "./load.tsx";

// NOW is Friday 2026-01-02 at 12:00.
beforeEach(() => {
  vi.stubEnv("TZ", "UTC");
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const form = () => within(screen.getByRole("form"));

const type = (label: string, value: string) =>
  fireEvent.change(form().getByLabelText(label), { target: { value } });

const openNew = async () => {
  fireEvent.click(screen.getByRole("button", { name: "New schedule" }));
  // The thread picker fills once the threads are in.
  await form().findByRole("option", { name: "East gate" });
};

const submit = async (label = "Create schedule") => {
  await act(async () => {
    fireEvent.click(form().getByRole("button", { name: label }));
  });
};

const preview = () =>
  within(form().getByRole("list", { name: "Next three runs" }))
    .getAllByRole("listitem")
    .map((item) => item.textContent);

test("creates a schedule, which appears with its next run", async () => {
  const { june } = renderSchedules({ view: { threadId: "gate" as SessionId } });
  await row("Wind watch");
  await openNew();

  type("Name", "North road");
  type("What June does", "Look at the north road.");
  type("When (cron: minute hour day month weekday)", "0 18 * * *");
  await submit();

  const created = await row("North road");
  expect(created.getByRole("timer").textContent).toBe("6h 0m");
  expect(screen.queryByRole("form")).toBeNull();
  expect(screen.getByRole("status").textContent).toBe("North road saved. Next at Fri 2 Jan 18:00.");
  expect((await june.schedules.list()).at(-1)).toMatchObject({
    prompt: "Look at the north road.",
    sessionId: "gate",
    timezone: "UTC",
  });
});

test("delivers into the open thread unless another is picked", async () => {
  const seeded = {
    ...seed,
    threads: [
      { id: "gate", title: "East gate" },
      { id: "mall", title: "Mall" },
    ],
  };
  const { june } = renderSchedules({ seeded, view: { threadId: "mall" as SessionId } });
  await row("Wind watch");
  await openNew();

  expect(form().getByLabelText<HTMLSelectElement>("Deliver to route").value).toBe("mall");
  type("Name", "North road");
  type("What June does", "Look.");
  type("Deliver to route", "gate");
  await submit();

  await row("North road");
  expect((await june.schedules.list()).at(-1)?.sessionId).toBe("gate");
});

test("sends the browser's zone", async () => {
  vi.stubEnv("TZ", "Asia/Tokyo");
  const { june } = renderSchedules();
  await row("Wind watch");
  await openNew();

  type("Name", "North road");
  type("What June does", "Look.");
  await submit();

  await row("North road");
  expect((await june.schedules.list()).at(-1)?.timezone).toBe("Asia/Tokyo");
});

test.each([
  ["*/15 * * * *", "every 15 min", ["Fri 2 Jan 12:15", "Fri 2 Jan 12:30", "Fri 2 Jan 12:45"]],
  ["0 */2 * * *", "every 2h at :00", ["Fri 2 Jan 14:00", "Fri 2 Jan 16:00", "Fri 2 Jan 18:00"]],
  ["0 18 * * 1-5", "weekdays at 18:00", ["Fri 2 Jan 18:00", "Mon 5 Jan 18:00", "Tue 6 Jan 18:00"]],
  ["0 9-10 * * *", "0 9-10 * * *", ["Sat 3 Jan 09:00", "Sat 3 Jan 10:00", "Sun 4 Jan 09:00"]],
  ["0 9 5,20 * *", "0 9 5,20 * *", ["Mon 5 Jan 09:00", "Tue 20 Jan 09:00", "Thu 5 Feb 09:00"]],
  // Day of month or day of week.
  ["0 0 13 * 0", "0 0 13 * 0", ["Sun 4 Jan 00:00", "Sun 11 Jan 00:00", "Tue 13 Jan 00:00"]],
])("previews %s in words and as its next three runs", async (cron, words, runs) => {
  renderSchedules();
  await row("Wind watch");
  await openNew();

  type("When (cron: minute hour day month weekday)", cron);

  expect(form().getByTestId("cron-words").textContent).toBe(words);
  expect(preview()).toEqual(runs);
});

test("fills the cron from a preset", async () => {
  renderSchedules();
  await row("Wind watch");
  await openNew();

  fireEvent.click(form().getByRole("button", { name: "Weekdays 18:00" }));

  const input = form().getByLabelText<HTMLInputElement>(
    "When (cron: minute hour day month weekday)",
  );
  expect(input.value).toBe("0 18 * * 1-5");
  expect(form().getByRole("button", { name: "Weekdays 18:00" }).getAttribute("aria-pressed")).toBe(
    "true",
  );
  expect(form().queryByRole("button", { name: "Every minute" })).toBeNull();
});

test.each([
  ["soon", 'Invalid cron expression "soon": use 5 fields, minute hour day month weekday.'],
  ["*/5 * * * *", "Too frequent: Schedules must be at least 15 minutes apart."],
])("flags %s inline and does not save it", async (cron, problem) => {
  const { june } = renderSchedules();
  await row("Wind watch");
  await openNew();
  type("Name", "North road");
  type("What June does", "Look.");

  type("When (cron: minute hour day month weekday)", cron);

  expect(form().getByText(problem)).toBeDefined();
  const input = form().getByLabelText("When (cron: minute hour day month weekday)");
  expect(input.getAttribute("aria-invalid")).toBe("true");
  expect(form().queryByRole("list", { name: "Next three runs" })).toBeNull();
  await submit();
  expect(screen.getByRole("form")).toBeDefined();
  expect(await june.schedules.list()).toHaveLength(3);
});

test("judges the minimum interval on the Schedule's clock, as June does", async () => {
  vi.stubEnv("TZ", "Europe/Berlin");
  renderSchedules();
  await row("Wind watch");
  // Berlin skips 02:00 to 03:00 on 2027-03-28, so 01:50 and 03:00 are ten minutes apart.
  vi.setSystemTime(new Date("2027-03-27T12:00:00Z"));
  await openNew();

  type("When (cron: minute hour day month weekday)", "0,50 1,3 * * *");

  expect(
    await form().findByText("Too frequent: Schedules must be at least 15 minutes apart."),
  ).toBeDefined();
});

test.each([
  ["", "Look.", "Give it a name."],
  ["North road", "  ", "Say what June should do."],
  ["North road", "Use AKIAABCDEFGHIJKLMNOP.", "Schedules can't carry secrets or personal details."],
  ["AKIAABCDEFGHIJKLMNOP", "Look.", "Schedules can't carry secrets or personal details."],
  ["North road", "Write to ada@example.com.", "Schedules can't carry secrets or personal details."],
])("does not save the name %j with the prompt %j", async (name, prompt, problem) => {
  const { june } = renderSchedules();
  await row("Wind watch");
  await openNew();
  type("Name", name);
  type("What June does", prompt);

  await submit();

  expect(form().getByRole("alert").textContent).toBe(problem);
  expect(await june.schedules.list()).toHaveLength(3);
});

test("saves a prompt that mentions a password in plain words", async () => {
  const { june } = renderSchedules();
  await row("Wind watch");
  await openNew();
  type("Name", "Reset");
  type("What June does", "Remind me reset my password");

  await submit();

  await row("Reset");
  expect((await june.schedules.list()).at(-1)).toMatchObject({
    prompt: "Remind me reset my password",
  });
});

test("says that scheduled runs cannot ask and risky tools are off", async () => {
  renderSchedules();
  await row("Wind watch");
  await openNew();

  expect(
    form().getByText(
      "Unattended policy: nobody is watching, so any ask becomes a denial and risky tools stay off.",
    ),
  ).toBeDefined();
});

test("says why June refused a schedule, and keeps what was typed", async () => {
  renderSchedules({
    client: (fake) => ({
      ...fake,
      schedules: {
        ...fake.schedules,
        create: () => Promise.reject(new JuneError("validation", "20 are active already.")),
      },
    }),
  });
  await row("Wind watch");
  await openNew();
  type("Name", "North road");
  type("What June does", "Look.");

  await submit();

  expect((await form().findByRole("alert")).textContent).toBe("20 are active already.");
  expect(form().getByLabelText<HTMLInputElement>("Name").value).toBe("North road");
});

test("edits a schedule, and leaves its zone alone while the cron is unchanged", async () => {
  vi.stubEnv("TZ", "Asia/Tokyo");
  const { june } = renderSchedules();
  const wind = await row("Wind watch");

  fireEvent.click(wind.getByRole("button", { name: "Edit Wind watch" }));
  expect(form().getByLabelText<HTMLInputElement>("Name").value).toBe("Wind watch");
  type("Name", "Wind round");
  await submit("Save");

  await row("Wind round");
  expect((await june.schedules.list())[0]).toMatchObject({
    name: "Wind round",
    prompt: "Check the wind.",
    sessionId: "gate",
    timezone: "UTC",
  });
});

test("closes the form on Cancel and hands the focus back", async () => {
  renderSchedules();
  await row("Wind watch");
  const opener = screen.getByRole("button", { name: "New schedule" });
  await openNew();
  expect(document.activeElement).toBe(form().getByLabelText("Name"));

  fireEvent.click(form().getByRole("button", { name: "Cancel" }));

  expect(screen.queryByRole("form")).toBeNull();
  expect(document.activeElement).toBe(opener);
});

test("opens the form with the message to schedule, daily at 07:00", async () => {
  const taken = vi.fn();
  renderSchedules({ view: { prefill: "Count the noise", onPrefillTaken: taken } });
  await row("Wind watch");

  expect(form().getByLabelText<HTMLTextAreaElement>("What June does").value).toBe(
    "Count the noise",
  );
  expect(
    form().getByLabelText<HTMLInputElement>("When (cron: minute hour day month weekday)").value,
  ).toBe("0 7 * * *");
  expect(taken).toHaveBeenCalled();
});

test("runs a schedule now: running, then how it ended", async () => {
  renderSchedules();
  const wind = await row("Wind watch");

  await act(async () => {
    fireEvent.click(wind.getByRole("button", { name: "Run now: Wind watch" }));
  });

  expect(await wind.findByText("last running")).toBeDefined();
  const button = wind.getByRole<HTMLButtonElement>("button", { name: "Running…: Wind watch" });
  expect(button.disabled).toBe(true);
  const log = within(screen.getByRole("list", { name: "Recent runs" }));
  expect(log.getByText("running")).toBeDefined();

  await act(() => vi.advanceTimersByTimeAsync(3000));

  await waitFor(() => expect(wind.getByText("last ok")).toBeDefined());
  expect(button.disabled).toBe(false);
  expect(log.queryByText("running")).toBeNull();
});

test("still renames a schedule whose prompt mentions a secret", async () => {
  const prompt = "Rotate AKIAABCDEFGHIJKLMNOP.";
  const { june } = renderSchedules({
    seeded: { ...seed, schedules: [{ id: "door", name: "Door", cron: "0 7 * * *", prompt }] },
  });
  const door = await row("Door");

  fireEvent.click(door.getByRole("button", { name: "Edit Door" }));
  expect(form().queryByRole("alert")).toBeNull();
  type("Name", "Door round");
  await submit("Save");

  await row("Door round");
  expect((await june.schedules.list())[0]).toMatchObject({ name: "Door round", prompt });
});
