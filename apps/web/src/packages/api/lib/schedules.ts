import { DEFAULT_TIMEZONE } from "@june/contracts/cron";
import type { ScheduleId } from "@june/contracts/ids";
import {
  type Run,
  type Schedule,
  type ScheduleCreateRequest,
  type ScheduleUpdateRequest,
  scheduleCreateRequestSchema,
  scheduleUpdateRequestSchema,
} from "@june/contracts/schedules";
import type { RunQuery } from "../client.ts";
import { JuneError } from "../errors.ts";
import { check } from "./check.ts";
import { type Collection, createCollection } from "./collection.ts";
import { createRunner, type RunnerDeps } from "./run-now.ts";
import {
  checkedSchedule,
  newSchedule,
  nextRunAt,
  refuseCron,
  refuseOverLimit,
  refusePrivate,
  seededRun,
  seededSchedule,
} from "./schedule-records.ts";
import type { SeedRun, SeedSchedule } from "./seed.ts";

/** The threads a Schedule can post in. */
export interface ScheduleThreads {
  readonly has: (id: string) => boolean;
  /** A new, empty thread, for a Schedule created without one. */
  readonly open: () => string;
}

function refuseUnknownThread(threads: ScheduleThreads, sessionId: string | undefined): void {
  if (sessionId !== undefined && !threads.has(sessionId)) {
    throw new JuneError("not_found", "session not found");
  }
}

function schedulesClient(
  schedules: Collection<Schedule>,
  threads: ScheduleThreads,
  now: () => number,
) {
  /** Missed firings are skipped: a next run in the past moves to the one after now. */
  const current = (schedule: Schedule): Schedule => {
    if (Date.parse(schedule.nextRunAt) > now()) return schedule;
    const { cron, timezone } = schedule;
    const next = { ...schedule, nextRunAt: nextRunAt(cron, timezone, now()) };
    schedules.replace(next);
    return next;
  };

  return {
    list: async (): Promise<Schedule[]> => schedules.list().map(current),
    update: async (id: ScheduleId, input: ScheduleUpdateRequest): Promise<Schedule> => {
      const changes = check(scheduleUpdateRequestSchema, input, "invalid schedule");
      const last = schedules.get(id);
      const merged = { ...last, ...changes };
      const retimed = merged.cron !== last.cron || merged.timezone !== last.timezone;
      const resumed = merged.status === "active" && last.status !== "active";
      refusePrivate(changes, last);
      if (retimed || resumed) refuseCron(merged.cron, merged.timezone, now());
      refuseUnknownThread(threads, changes.sessionId);
      if (resumed) refuseOverLimit(schedules.list());
      const next = checkedSchedule({
        ...merged,
        nextRunAt:
          retimed || resumed ? nextRunAt(merged.cron, merged.timezone, now()) : last.nextRunAt,
      });
      schedules.replace(next);
      return next;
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
  deps: RunnerDeps & {
    readonly threads: ScheduleThreads;
    /** Told of each Schedule created, changed or deleted. */
    readonly onScheduleChange?: () => void;
  },
) {
  const { now, nextId } = deps;
  const schedules = createCollection<Schedule>(
    seeds.schedules.map((seed) => seededSchedule(seed, now())),
    "schedule",
    deps.onScheduleChange,
  );
  const runs = createCollection<Run>(
    seeds.runs.map((seed) => seededRun(seed, now())),
    "run",
    deps.onRun,
  );
  const runNow = createRunner(schedules, runs, deps);

  const { threads } = deps;

  const create = (input: ScheduleCreateRequest, originSessionId?: string): Schedule => {
    const request = check(scheduleCreateRequestSchema, input, "invalid schedule");
    refuseCron(request.cron, request.timezone ?? DEFAULT_TIMEZONE, now());
    refuseUnknownThread(threads, request.sessionId);
    refuseOverLimit(schedules.list());
    // Opened last, so that a refusal leaves no thread behind.
    const sessionId = request.sessionId ?? originSessionId ?? threads.open();
    const created = newSchedule(request, { id: nextId("schedule"), now: now() }, sessionId);
    schedules.add(created);
    return created;
  };

  return {
    create,
    client: {
      ...schedulesClient(schedules, threads, now),
      create: async (input: ScheduleCreateRequest) => {
        refusePrivate(input);
        return create(input);
      },
      runNow: async (id: ScheduleId) => runNow(id),
    },
    jobRuns: jobRunsClient(runs),
  };
}
