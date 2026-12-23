import { runListSchema, scheduleListSchema } from "@june/contracts/schedules";
import { expect, test } from "vitest";
import { createFakeClient, type FakeSeed } from "../fake.ts";
import { manualClock } from "./manual-clock.ts";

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

const runNow = async (client: Fake, id: string) => {
  const started = await client.schedules.runNow((await only(client, id)).id);
  const [settled] = await client.jobRuns.list({ scheduleId: started.scheduleId });
  return { started, settled };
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
  { cron: "0 9 * * *", prompt: "Say the password." },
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
  const client = fake();

  const { started, settled } = await runNow(client, "wind");

  expect(started).toMatchObject({ status: "running", finishedAt: null });
  expect(settled).toMatchObject({ id: started.id, status: "succeeded", error: null });
  expect(settled?.finishedAt).not.toBeNull();
  const [thread] = (await client.threads.list()).items;
  const [result] = thread ? (await client.messages.list(thread.id)).items : [];
  expect(result).toMatchObject({ role: "assistant", kind: "scheduled_result" });
  expect(result?.content).toMatch(/^Scheduled · Check the wind\n\nWind from /);
});

test("the radio scan fails every other time", async () => {
  const client = fake();

  const first = await runNow(client, "radio");
  const second = await runNow(client, "radio");

  expect(first.settled).toMatchObject({ status: "failed", error: "No signal on 104.7." });
  expect(second.settled?.status).toBe("succeeded");
});

test("a run that wants to delete is denied, since nobody can be asked", async () => {
  const client = fake();

  const { settled } = await runNow(client, "compact");

  expect(settled).toMatchObject({
    status: "failed",
    error: "Wanted to delete; asks are denied when unattended.",
  });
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
