import type { ScheduleId } from "@june/contracts/ids";
import {
  type Run,
  type Schedule,
  type ScheduleCreateRequest,
  type ScheduleUpdateRequest,
  scheduleUpdateRequestSchema,
} from "@june/contracts/schedules";
import type { RunQuery } from "../client.ts";
import { check } from "./check.ts";
import { type Collection, createCollection } from "./collection.ts";
import { createRunner, type RunnerDeps } from "./run-now.ts";
import {
  newSchedule,
  nextRunAt,
  type ScheduleRecord,
  scheduleRecord,
  seededRun,
  seededSchedule,
  toSchedule,
} from "./schedule-records.ts";
import type { SeedRun, SeedSchedule } from "./seed.ts";

function schedulesClient(schedules: Collection<ScheduleRecord>, now: () => number) {
  /** Missed firings are skipped: a next run in the past moves to the one after now. */
  const current = (schedule: ScheduleRecord): ScheduleRecord => {
    if (Date.parse(schedule.nextRunAt) > now()) return schedule;
    const { cron, timezone } = schedule;
    const next = { ...schedule, nextRunAt: nextRunAt(cron, timezone, now()) };
    schedules.replace(next);
    return next;
  };

  return {
    list: async (): Promise<Schedule[]> =>
      schedules.list().map((schedule) => toSchedule(current(schedule))),
    update: async (id: ScheduleId, input: ScheduleUpdateRequest): Promise<Schedule> => {
      const changes = check(scheduleUpdateRequestSchema, input, "invalid schedule");
      const before = schedules.get(id);
      const merged = { ...toSchedule(before), ...changes };
      const next = scheduleRecord(
        { ...merged, nextRunAt: nextRunAt(merged.cron, merged.timezone, now()) },
        changes.sessionId ?? before.originSessionId,
      );
      schedules.replace(next);
      return toSchedule(next);
    },
    delete: async (id: ScheduleId): Promise<void> => schedules.remove(id),
  };
}

const jobRunsClient = (runs: Collection<Run>) => ({
  list: async ({ scheduleId, status, limit }: RunQuery = {}): Promise<Run[]> =>
    runs
      .list()
      .filter((run) => !scheduleId || run.scheduleId === scheduleId)
      .filter((run) => !status || run.status === status)
      .toReversed()
      .toSorted((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))
      .slice(0, limit),
});

export function createSchedules(
  seeds: { readonly schedules: readonly SeedSchedule[]; readonly runs: readonly SeedRun[] },
  deps: RunnerDeps,
) {
  const { now, nextId } = deps;
  const schedules = createCollection<ScheduleRecord>(
    seeds.schedules.map((seed) => seededSchedule(seed, now())),
    "schedule",
  );
  const runs = createCollection<Run>(
    seeds.runs.map((seed) => seededRun(seed, now())),
    "run",
    deps.onRun,
  );
  const runNow = createRunner(schedules, runs, deps);

  const create = (input: ScheduleCreateRequest, originSessionId?: string): Schedule => {
    const at = { id: nextId("schedule"), now: now() };
    const created = newSchedule(input, at, originSessionId);
    schedules.add(created);
    return toSchedule(created);
  };

  return {
    create,
    client: {
      ...schedulesClient(schedules, now),
      create: async (input: ScheduleCreateRequest) => create(input),
      runNow: async (id: ScheduleId) => runNow(id),
    },
    jobRuns: jobRunsClient(runs),
  };
}
