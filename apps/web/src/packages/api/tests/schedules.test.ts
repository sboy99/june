import { runListSchema, type Schedule, scheduleListSchema } from "@june/contracts/schedules";
import { expect, test, vi } from "vitest";
import { createFakeClient, type FakeSeed } from "../fake.ts";
import { manualClock, steppingClock } from "./manual-clock.ts";

// The manual clock starts on Friday 2026-01-02 at 12:00 UTC.

const SEED: FakeSeed = {
  threads: [{ id: "gate", title: "East gate" }],
  memories: [],
  schedules: [
    { id: "wind", cron: "*/15 * * * *", prompt: "Check the wind.", sessionId: "gate" },
    { id: "radio", cron: "0 */2 * * *", prompt: "Scan the radio.", sessionId: "gate" },
    { id: "compact", cron: "30 3 * * *", prompt: "Delete old memories.", status: "paused" },
  ],
  runs: [
    { id: "r1", scheduleId: "wind", status: "succeeded", startedAt: "2026-01-02T11:00:00.000Z" },
    { id: "r2", scheduleId: "radio", status: "failed", startedAt: "2026-01-02T11:30:00.000Z" },
  ],
};

const fake = () => createFakeClient({ seed: SEED, clock: manualClock() });
type Fake = ReturnType<typeof fake>;

const only = async (client: Fake, id: string) => {
  const found = (await client.schedules.list()).find((s) => s.id === id);
  if (!found) throw new Error(`no schedule ${id}`);
  return found;
};

/** Fires a Schedule, and reads its Run once it has ended: the manual clock never waits. */
const runNow = async (client: Fake, id: string) => {
  const { id: scheduleId } = await only(client, id);
  await client.schedules.runNow(scheduleId);
  const [run] = await client.jobRuns.list({ scheduleId, limit: 1 });
  return run;
};

/** The thread and what has been posted in it, oldest first. */
const gate = async (client: Fake) => {
  const thread = (await client.threads.list()).items.find((item) => item.id === "gate");
  if (!thread) throw new Error("no thread");
  return { thread, posted: (await client.messages.list(thread.id)).items.toReversed() };
};

test("lists seeded schedules with their next run", async () => {
  const list = scheduleListSchema.parse(await fake().schedules.list());

  expect(list.map((s) => [s.id, s.status, s.nextRunAt])).toEqual([
    ["wind", "active", "2026-01-02T12:15:00.000Z"],
    ["radio", "active", "2026-01-02T14:00:00.000Z"],
    ["compact", "paused", "2026-01-03T03:30:00.000Z"],
  ]);
});

test.each([
  ["0 18 * * 1-5", "UTC", "2026-01-02T18:00:00.000Z"],
  ["0 9 * * 1,3", "UTC", "2026-01-05T09:00:00.000Z"],
  ["0 0 13 * 0", "UTC", "2026-01-04T00:00:00.000Z"],
  ["0 0 1 3 7", "UTC", "2026-03-01T00:00:00.000Z"],
  ["0 18 * * *", "Asia/Kolkata", "2026-01-02T12:30:00.000Z"],
  ["0 9 * * *", "America/New_York", "2026-01-02T14:00:00.000Z"],
])("creates %s in %s, next firing at %s", async (cron, timezone, next) => {
  const client = fake();

  const created = await client.schedules.create({ cron, timezone, prompt: "Look." });

  expect(created).toMatchObject({ cron, timezone, status: "active", nextRunAt: next });
  expect(await only(client, created.id)).toEqual(created);
});

test.each([
  { cron: "soon", prompt: "Look." },
  { cron: "0 0 30 2 *", prompt: "Look." },
  { cron: "0 9 * * *", prompt: "Look.", timezone: "Mars/Olympus" },
  { cron: "0 9 * * *", prompt: "Use AKIAABCDEFGHIJKLMNOP." },
  { cron: "0 9 * * *", prompt: "" },
])("refuses to create %o", async (input) => {
  await expect(fake().schedules.create(input)).rejects.toMatchObject({ kind: "validation" });
});

test("updates the cron and pauses, and the next run follows", async () => {
  const client = fake();
  const { id } = await only(client, "wind");

  const updated = await client.schedules.update(id, { cron: "0 20 * * *", status: "paused" });

  expect(updated).toMatchObject({
    cron: "0 20 * * *",
    status: "paused",
    prompt: "Check the wind.",
    nextRunAt: "2026-01-02T20:00:00.000Z",
  });
  expect(await only(client, "wind")).toEqual(updated);
});

test("skips the runs it missed", async () => {
  const clock = manualClock();
  const client = createFakeClient({ seed: SEED, clock });
  await clock.sleep(60 * 60_000);

  expect((await only(client, "wind")).nextRunAt).toBe("2026-01-02T13:15:00.000Z");
});

test("deletes a schedule and keeps its past runs", async () => {
  const client = fake();
  const { id } = await only(client, "wind");

  await client.schedules.delete(id);

  expect((await client.schedules.list()).map((s) => s.id)).toEqual(["radio", "compact"]);
  expect((await client.jobRuns.list({ scheduleId: id })).map((r) => r.id)).toEqual(["r1"]);
  await expect(client.schedules.runNow(id)).rejects.toMatchObject({ kind: "not_found" });
});

test("lists runs newest first, by status and limit", async () => {
  const client = fake();

  const all = runListSchema.parse(await client.jobRuns.list());

  expect(all.map((r) => r.id)).toEqual(["r2", "r1"]);
  expect((await client.jobRuns.list({ status: "failed" })).map((r) => r.id)).toEqual(["r2"]);
  expect((await client.jobRuns.list({ limit: 1 })).map((r) => r.id)).toEqual(["r2"]);
});

test("runs now: running, then succeeded, with the result posted in its thread", async () => {
  const client = createFakeClient({ seed: SEED, clock: steppingClock() });
  const { id, nextRunAt } = await only(client, "wind");

  await client.schedules.runNow(id);
  const [started] = await client.jobRuns.list({ scheduleId: id, limit: 1 });

  expect(started).toMatchObject({ status: "running", finishedAt: null });
  await vi.waitFor(async () => {
    const [settled] = await client.jobRuns.list({ scheduleId: id, limit: 1 });
    expect(settled).toMatchObject({ id: started?.id, status: "succeeded", error: null });
    expect(settled?.finishedAt).not.toBeNull();
  });
  const { posted } = await gate(client);
  expect(posted).toMatchObject([{ role: "assistant", kind: "scheduled_result" }]);
  expect(posted[0]?.content).toMatch(/^Scheduled · Check the wind\n\nWind from /);
  expect((await only(client, "wind")).nextRunAt).toBe(nextRunAt);
});

test("runs a paused schedule too", async () => {
  const client = fake();

  const run = await runNow(client, "compact");

  expect(run?.scheduleId).toBe("compact");
  expect((await only(client, "compact")).status).toBe("paused");
});

test("a failed run posts exactly one error, and its thread reads failed", async () => {
  const client = fake();

  const run = await runNow(client, "radio");

  expect(run).toMatchObject({ status: "failed", error: "No signal on 104.7." });
  const { thread, posted } = await gate(client);
  expect(posted.map((message) => message.kind)).toEqual(["error"]);
  expect(thread.failed).toBe(true);
});

test("the radio scan fails every other time, and a good run clears the thread", async () => {
  const client = fake();

  await runNow(client, "radio");
  const second = await runNow(client, "radio");

  expect(second?.status).toBe("succeeded");
  expect((await gate(client)).thread.failed).toBe(false);
});

test("a run that wants to delete is denied, since nobody can be asked, and warns once", async () => {
  const client = fake();
  const { id } = await client.schedules.create({
    cron: "0 9 * * *",
    prompt: "Delete old memories.",
    sessionId: (await gate(client)).thread.id,
  });

  await client.schedules.runNow(id);

  const [run] = await client.jobRuns.list({ scheduleId: id });
  expect(run).toMatchObject({
    status: "denied",
    error: "Wanted to delete; asks are denied when unattended.",
  });
  const { thread, posted } = await gate(client);
  expect(posted.map((message) => message.kind)).toEqual(["warn"]);
  expect(thread.failed).toBeFalsy();
});

test("names a schedule, or derives the name from the prompt, and names its thread", async () => {
  const client = fake();
  const { thread } = await gate(client);
  const input = { cron: "0 9 * * *", prompt: "Look at the north road." };

  const derived = await client.schedules.create(input);
  const named = await client.schedules.create({ ...input, name: "Road", sessionId: thread.id });
  const renamed = await client.schedules.update(derived.id, {
    name: "North",
    sessionId: thread.id,
  });

  expect(derived).toMatchObject({ name: "Look at the" });
  expect(named).toMatchObject({ name: "Road", sessionId: "gate" });
  expect(renamed).toMatchObject({ name: "North", sessionId: "gate" });
});

test("opens a new thread for a schedule created without one, and delivers into it", async () => {
  const client = fake();

  const created = await client.schedules.create({ cron: "0 9 * * *", prompt: "Check the wind." });

  const { items } = await client.threads.list();
  expect(items.map((thread) => thread.id)).toContain(created.sessionId);
  expect(created.sessionId).not.toBe("gate");
  await client.schedules.runNow(created.id);
  await vi.waitFor(async () => {
    const posted = await client.messages.list(
      created.sessionId as NonNullable<Schedule["sessionId"]>,
    );
    expect(posted.items.map((message) => message.kind)).toEqual(["scheduled_result"]);
  });
});

test("refuses a thread nobody has, on create and on update, and opens none", async () => {
  const client = fake();
  const { id } = await only(client, "wind");
  const sessionId = "nowhere" as NonNullable<Schedule["sessionId"]>;
  const before = (await client.threads.list()).items.length;

  await expect(
    client.schedules.create({ cron: "0 9 * * *", prompt: "Look.", sessionId }),
  ).rejects.toMatchObject({ kind: "not_found" });
  await expect(client.schedules.update(id, { sessionId })).rejects.toMatchObject({
    kind: "not_found",
  });

  expect((await client.threads.list()).items).toHaveLength(before);
  expect(await only(client, "wind")).toMatchObject({ sessionId: "gate" });
});

test.each([
  { prompt: "Use AKIAABCDEFGHIJKLMNOP." },
  { name: "AKIAABCDEFGHIJKLMNOP" },
  { prompt: "Write to ada@example.com." },
])("refuses a secret or a personal detail on create and on update: %o", async (secret) => {
  const client = fake();
  const before = await only(client, "wind");

  await expect(
    client.schedules.create({ cron: "0 9 * * *", prompt: "Look.", ...secret }),
  ).rejects.toMatchObject({
    kind: "validation",
    message: "Schedules can't carry secrets or personal details.",
  });
  await expect(client.schedules.update(before.id, secret)).rejects.toMatchObject({
    kind: "validation",
  });
  expect(await only(client, "wind")).toEqual(before);
});

test("checks only the fields changed, so a schedule that holds a key can be re-timed", async () => {
  const prompt = "Rotate AKIAABCDEFGHIJKLMNOP.";
  const client = createFakeClient({
    seed: { schedules: [{ id: "door", cron: "0 7 * * *", prompt }] },
    clock: manualClock(),
  });
  const { id, name } = await only(client, "door");

  await expect(
    client.schedules.update(id, { name, prompt, cron: "0 9 * * *" }),
  ).resolves.toMatchObject({ cron: "0 9 * * *", prompt });
});

test.each(["* * * * *", "*/5 * * * *", "0,10 * * * *"])(
  "refuses %s, which fires within 15 minutes, on create and on a cron edit",
  async (cron) => {
    const client = fake();
    const { id } = await only(client, "wind");
    const refusal = {
      kind: "validation",
      message: "Too frequent: Schedules must be at least 15 minutes apart.",
    };

    await expect(client.schedules.create({ cron, prompt: "Look." })).rejects.toMatchObject(refusal);
    await expect(client.schedules.update(id, { cron })).rejects.toMatchObject(refusal);
  },
);

test("holds 20 active schedules at most, when creating and when resuming", async () => {
  const client = fake();
  const input = { cron: "0 9 * * *", prompt: "Look." };
  // Two of the seeded three are active.
  for (let count = 2; count < 20; count += 1) await client.schedules.create(input);
  const { id } = await only(client, "compact");
  const full = {
    kind: "validation",
    message: "Schedule limit reached: 20 active Schedules. Delete or pause one first.",
  };

  await expect(client.schedules.create(input)).rejects.toMatchObject(full);
  await expect(client.schedules.update(id, { status: "active" })).rejects.toMatchObject(full);
  await expect(
    client.schedules.update((await only(client, "wind")).id, { name: "Wind" }),
  ).resolves.toBeDefined();
});

test("has the prototype's schedules and runs when none are seeded", async () => {
  const client = createFakeClient({ clock: manualClock() });

  expect((await client.schedules.list()).map((s) => s.cron)).toEqual([
    "*/15 * * * *",
    "0 */2 * * *",
    "0 17 * * *",
    "30 3 * * *",
  ]);
  expect(await client.jobRuns.list()).toHaveLength(3);
});
