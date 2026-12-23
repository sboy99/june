import type { ScheduleId } from "@june/contracts/ids";
import {
  type Run,
  runSchema,
  type Schedule,
  type ScheduleCreateRequest,
  type ScheduleUpdateRequest,
  scheduleCreateRequestSchema,
  scheduleSchema,
  scheduleUpdateRequestSchema,
} from "@june/contracts/schedules";
import type { RunQuery } from "../client.ts";
import { JuneError } from "../errors.ts";
import { check, looksSecret } from "./check.ts";
import { createCollection } from "./collection.ts";
import { nextFire } from "./cron.ts";
import { fireOutcome } from "./fire.ts";
import type { SeedRun, SeedSchedule } from "./seed.ts";

/** A Schedule, and the Session its results are delivered into. */
interface ScheduleRecord extends Schedule {
  readonly originSessionId: string | undefined;
}

export interface SchedulesDeps {
  readonly now: () => number;
  readonly wait: (ms: number) => Promise<void>;
  readonly random: () => number;
  readonly nextId: (kind: string) => string;
  /** Posts a Run's result into a Session, if the Session is there. */
  readonly deliver: (sessionId: string, runId: string, content: string) => void;
}

const iso = (at: number) => new Date(at).toISOString();

const toSchedule = ({ originSessionId: _, ...schedule }: ScheduleRecord): Schedule => schedule;

export function createSchedules(
  seeds: { readonly schedules: readonly SeedSchedule[]; readonly runs: readonly SeedRun[] },
  { now, wait, random, nextId, deliver }: SchedulesDeps,
) {
  const nextRunAt = (cron: string, timezone: string): string => {
    const next = nextFire(cron, timezone, now());
    if (next === null) throw new JuneError("validation", "that cron never fires");
    return iso(next);
  };

  const record = (fields: Record<string, unknown>, originSessionId: string | undefined) => ({
    ...check(scheduleSchema, fields, "invalid schedule"),
    originSessionId,
  });

  const seeded = seeds.schedules.map((seed) => {
    const { sessionId, timezone = "UTC", status = "active", ...rest } = seed;
    const next = nextRunAt(seed.cron, timezone);
    const fields = { ...rest, timezone, status, nextRunAt: next, createdAt: iso(now()) };
    return record(fields, sessionId);
  });
  const schedules = createCollection<ScheduleRecord>(seeded, "schedule");

  const runs = createCollection<Run>(
    seeds.runs.map((seed) => {
      const startedAt = seed.startedAt ?? iso(now());
      const run = {
        sessionId: `${seed.id}-session`,
        error: null,
        ...seed,
        startedAt,
        fireTime: startedAt,
        finishedAt: seed.status === "running" ? null : startedAt,
      };
      return check(runSchema, run, "invalid seed");
    }),
    "run",
  );

  /** Missed firings are skipped: a next run in the past moves to the one after now. */
  const current = (schedule: ScheduleRecord): ScheduleRecord => {
    if (Date.parse(schedule.nextRunAt) > now()) return schedule;
    const next = { ...schedule, nextRunAt: nextRunAt(schedule.cron, schedule.timezone) };
    schedules.replace(next);
    return next;
  };

  const create = (input: ScheduleCreateRequest, originSessionId?: string): Schedule => {
    const request = check(scheduleCreateRequestSchema, input, "invalid schedule");
    if (looksSecret(request.prompt)) {
      throw new JuneError("validation", "Schedules can't carry secrets.", { status: 422 });
    }
    const timezone = request.timezone ?? "UTC";
    const created = record(
      {
        ...request,
        id: nextId("schedule"),
        timezone,
        status: "active",
        nextRunAt: nextRunAt(request.cron, timezone),
        createdAt: iso(now()),
      },
      originSessionId,
    );
    schedules.add(created);
    return toSchedule(created);
  };

  let fired: ReadonlyMap<string, number> = new Map();

  /** Ends a Run some time later, as the prototype's simulated job does. */
  const settle = async (run: Run, schedule: ScheduleRecord, attempt: number) => {
    await wait(600 + random() * 1400);
    const { error, message } = fireOutcome(schedule.prompt, attempt, random);
    runs.replace({
      ...run,
      status: error ? "failed" : "succeeded",
      error,
      finishedAt: iso(now()),
    });
    if (schedule.originSessionId) deliver(schedule.originSessionId, run.id, message);
  };

  const runNow = (id: ScheduleId): Run => {
    const schedule = schedules.get(id);
    const attempt = (fired.get(id) ?? 0) + 1;
    fired = new Map([...fired, [id, attempt]]);
    const runId = nextId("run");
    const run = runSchema.parse({
      id: runId,
      scheduleId: id,
      sessionId: `${runId}-session`,
      fireTime: iso(now()),
      status: "running",
      error: null,
      startedAt: iso(now()),
      finishedAt: null,
    });
    runs.add(run);
    settle(run, schedule, attempt).catch((cause: unknown) => {
      runs.replace({ ...run, status: "failed", error: String(cause), finishedAt: iso(now()) });
    });
    return run;
  };

  return {
    create,
    client: {
      list: async (): Promise<Schedule[]> =>
        schedules.list().map((schedule) => toSchedule(current(schedule))),
      create: async (input: ScheduleCreateRequest) => create(input),
      update: async (id: ScheduleId, input: ScheduleUpdateRequest): Promise<Schedule> => {
        const changes = check(scheduleUpdateRequestSchema, input, "invalid schedule");
        const before = schedules.get(id);
        const merged = { ...toSchedule(before), ...changes };
        const next = record(
          { ...merged, nextRunAt: nextRunAt(merged.cron, merged.timezone) },
          before.originSessionId,
        );
        schedules.replace(next);
        return toSchedule(next);
      },
      delete: async (id: ScheduleId): Promise<void> => schedules.remove(id),
      runNow: async (id: ScheduleId) => runNow(id),
    },
    jobRuns: {
      list: async ({ scheduleId, status, limit }: RunQuery = {}): Promise<Run[]> =>
        runs
          .list()
          .filter((run) => !scheduleId || run.scheduleId === scheduleId)
          .filter((run) => !status || run.status === status)
          .toReversed()
          .toSorted((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))
          .slice(0, limit),
    },
  };
}
