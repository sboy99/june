import { nextFireAfter } from "@june/contracts/cron";
import { type ScheduleId, scheduleIdSchema, sessionIdSchema } from "@june/contracts/ids";
import {
  MAX_ACTIVE_SCHEDULES,
  type Schedule,
  type ScheduleCreateRequest,
} from "@june/contracts/schedules";
import { afterEach, describe, expect, test, vi } from "vitest";
import type { JuneClient } from "../client.ts";

const notFound = { kind: "not_found" };
const refused = { kind: "validation", status: 422 };
const unknownSchedule = scheduleIdSchema.parse("no-such-schedule");

/** How long a Run may take to show: the server's worker polls for it. */
const RUN_WAIT = { timeout: 20_000, interval: 100 };

/** What the client would preview as the next run, counted from the moment June stored it. */
const previewed = ({ cron, timezone, createdAt }: Schedule) =>
  new Date(nextFireAfter(cron, timezone, Date.parse(createdAt)) ?? 0).toISOString();

/** What both adapters promise for Schedules and their Runs. */
export function describeSchedulesContract(client: () => JuneClient): void {
  describe("schedules", () => {
    // Each test leaves no Schedule behind, since both adapters keep them from one test to the next.
    afterEach(async () => {
      for (const { id } of await client().schedules.list()) await client().schedules.delete(id);
    });

    /** A Schedule that does not come due while a test runs. */
    const make = (rest: Partial<ScheduleCreateRequest> = {}) =>
      client().schedules.create({ cron: "0 7 1 1 *", prompt: "Check the wind.", ...rest });

    const listed = async (id: ScheduleId) =>
      (await client().schedules.list()).find((schedule) => schedule.id === id);

    test("lists what it created, oldest first, named after its prompt in a new thread", async () => {
      const first = await make();
      const second = await make({ name: "Scan radio", prompt: "Scan the radio." });

      expect(first).toMatchObject({ name: "Check the wind", timezone: "UTC", status: "active" });
      const thread = sessionIdSchema.parse(first.sessionId);
      expect((await client().messages.list(thread)).items).toEqual([]);
      expect(await client().schedules.list()).toEqual([first, second]);
    });

    test.each([
      ["*/15 * * * *", "UTC"],
      ["0 */2 * * *", "Asia/Kolkata"],
      ["0 18 * * 1-5", "America/New_York"],
      ["30 6 1,15 * 1", "Europe/Berlin"],
    ])("names the next run of %s in %s as the client previews it", async (cron, timezone) => {
      const schedule = await make({ cron, timezone });

      expect(schedule.nextRunAt).toBe(previewed(schedule));
    });

    test("changes the fields named, and pauses and resumes", async () => {
      const { sessionId } = await client().threads.create();
      const { id } = await make();

      const edited = await client().schedules.update(id, {
        name: "Wind",
        cron: "0 9 * * *",
        timezone: "Europe/Berlin",
        sessionId,
      });
      const paused = await client().schedules.update(id, { status: "paused" });

      expect(edited).toMatchObject({ name: "Wind", cron: "0 9 * * *", sessionId });
      expect(paused).toEqual({ ...edited, status: "paused" });
      expect(await listed(id)).toEqual(paused);
      await expect(client().schedules.update(id, { status: "active" })).resolves.toMatchObject({
        status: "active",
      });
    });

    test("refuses a bad cron, a too frequent one and a secret, and stores nothing", async () => {
      const secret = `key: sk-proj-${"a1B2c3D4".repeat(5)}`;

      await expect(make({ cron: "every day" })).rejects.toMatchObject(refused);
      await expect(make({ cron: "* * * * *" })).rejects.toMatchObject(refused);
      await expect(make({ prompt: secret })).rejects.toMatchObject(refused);
      await expect(make({ prompt: "Write to ada@example.com." })).rejects.toMatchObject(refused);
      await expect(make({ sessionId: sessionIdSchema.parse("nobody") })).rejects.toMatchObject(
        notFound,
      );

      expect(await client().schedules.list()).toEqual([]);
    });

    test("holds no more active Schedules than the cap", async () => {
      for (let n = 0; n < MAX_ACTIVE_SCHEDULES; n++) await make();

      await expect(make()).rejects.toMatchObject(refused);
    });

    test("deletes a Schedule once, and knows none of it afterwards", async () => {
      const { id } = await make();

      await client().schedules.delete(id);

      expect(await listed(id)).toBeUndefined();
      await expect(client().schedules.delete(id)).rejects.toMatchObject(notFound);
      await expect(client().schedules.runNow(unknownSchedule)).rejects.toMatchObject(notFound);
      await expect(
        client().schedules.update(unknownSchedule, { status: "paused" }),
      ).rejects.toMatchObject(notFound);
    });

    test("runs a paused Schedule now, without moving its next run", async () => {
      const { id } = await make();
      const paused = await client().schedules.update(id, { status: "paused" });

      await client().schedules.runNow(id);

      await vi.waitFor(async () => {
        const [run] = await client().jobRuns.list({ scheduleId: id });
        expect(run).toMatchObject({ scheduleId: id, status: "succeeded", error: null });
      }, RUN_WAIT);
      expect(await listed(id)).toEqual(paused);
    }, 30_000);

    test("lists Runs newest first, by status and up to a limit, after the delete too", async () => {
      const { id } = await make();
      const runs = () => client().jobRuns.list({ scheduleId: id, status: "succeeded" });
      await client().schedules.runNow(id);
      await vi.waitFor(async () => expect(await runs()).toHaveLength(1), RUN_WAIT);
      await client().schedules.runNow(id);
      await vi.waitFor(async () => expect(await runs()).toHaveLength(2), RUN_WAIT);
      const [newest] = await runs();

      await client().schedules.delete(id);

      expect(await client().jobRuns.list({ scheduleId: id, limit: 1 })).toEqual([newest]);
      expect(await client().jobRuns.list({ scheduleId: id, status: "failed" })).toEqual([]);
    }, 60_000);

    test("says schedule_changed when one is created, changed and deleted", async () => {
      const controller = new AbortController();
      const events = client().events(controller.signal)[Symbol.asyncIterator]();
      /** The next event about a Schedule; what the Runs before this one left behind is passed over. */
      const next = async () => {
        for (;;) {
          const type = (await events.next()).value?.type;
          if (type === "schedule_changed" || type === undefined) return type;
        }
      };
      expect((await events.next()).value?.type).toBe("ready");

      const { id } = await make();
      expect(await next()).toBe("schedule_changed");
      await client().schedules.update(id, { status: "paused" });
      expect(await next()).toBe("schedule_changed");
      await client().schedules.delete(id);
      expect(await next()).toBe("schedule_changed");

      controller.abort();
    });
  });
}
