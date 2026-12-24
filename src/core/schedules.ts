import type { NewJob } from "./jobs.ts";
import type { AlertSeverity } from "./session.ts";
import { isoAt } from "./time.ts";

export type ScheduleStatus = "active" | "paused";

/** A recurring instruction owned by a user. Timestamps are ISO UTC strings. */
export interface Schedule {
  readonly id: string;
  readonly userId: string;
  readonly cron: string;
  /** IANA timezone the cron expression is read in. */
  readonly timezone: string;
  /** Redacted by Gate 1 before it is stored. */
  readonly prompt: string;
  /** The Session the Schedule was created in; Run results are delivered there. */
  readonly originSessionId: string;
  readonly status: ScheduleStatus;
  readonly nextRunAt: string;
  readonly createdAt: string;
}

export type RunStatus = "running" | "succeeded" | "failed";

/** One firing of a Schedule. It outlives the Schedule: deleting a Schedule keeps its Runs. */
export interface Run {
  readonly id: string;
  readonly userId: string;
  readonly scheduleId: string;
  readonly sessionId: string;
  /** The cron fire time this Run is for (ISO UTC). */
  readonly fireTime: string;
  readonly status: RunStatus;
  readonly error: string | null;
  readonly startedAt: string;
  readonly finishedAt: string | null;
}

export interface RunOutcome {
  readonly status: Exclude<RunStatus, "running">;
  readonly error: string | null;
  readonly finishedAt: string;
}

/** Data access for Schedules, scoped by `userId` except the scheduler's cross-user `listDue`. */
export interface IScheduleRepository {
  insert(schedule: Schedule): Promise<void>;
  findById(userId: string, id: string): Promise<Schedule | null>;
  /** Oldest first. */
  listByUser(userId: string): Promise<readonly Schedule[]>;
  /** Inserts only while the user has fewer than `maxActive` active Schedules; the check and insert are one step. Returns false when at the cap. */
  insertIfUnderLimit(schedule: Schedule, maxActive: number): Promise<boolean>;
  /** Hard delete. Returns false when it is unknown or belongs to another user. Its Runs stay. */
  delete(userId: string, id: string): Promise<boolean>;
  /**
   * Pause or resume, optionally moving `nextRunAt` in the same write (resume recomputes it from now).
   * Returns false when it is unknown or belongs to another user.
   */
  setStatus(
    userId: string,
    id: string,
    status: ScheduleStatus,
    nextRunAt?: string,
  ): Promise<boolean>;
  /** Scheduler, across users: active Schedules with `nextRunAt <= now` (ISO UTC). */
  listDue(now: string): Promise<readonly Schedule[]>;
}

/** Data access for Runs, scoped by `userId`. */
export interface IRunRepository {
  insert(run: Run): Promise<void>;
  findById(userId: string, id: string): Promise<Run | null>;
  /** Newest first; optionally one Schedule's Runs. */
  listByUser(userId: string, scheduleId?: string): Promise<readonly Run[]>;
  /** Returns false when the Run is unknown, belongs to another user, or already finished. */
  finish(userId: string, id: string, outcome: RunOutcome): Promise<boolean>;
}

/** What an alert says. At most one is raised per Run. */
export interface RunAlert {
  readonly userId: string;
  readonly scheduleId: string;
  readonly runId: string;
  readonly originSessionId: string;
  readonly traceId: string;
  /** `error` when the Run failed, `warn` when it only had Tool calls denied. */
  readonly severity: AlertSeverity;
  readonly summary: string;
}

/** Tells the user a Run failed or was denied a risky Tool call. */
export interface IAlerter {
  alert(alert: RunAlert): Promise<void>;
}

/** The scheduler's one atomic step: queue a Run Job and move the Schedule's next fire time together. */
export interface IScheduleFirer {
  /**
   * In one transaction: inserts `job` when there is one (ignored when its id already exists, which
   * makes a re-fire safe) and moves the Schedule from `expectedNextRunAt` to `nextRunAt`. Returns
   * false, changing nothing, when the Schedule is gone, paused, or no longer at `expectedNextRunAt`.
   */
  fire(
    scheduleId: string,
    expectedNextRunAt: string,
    nextRunAt: string,
    job: NewJob | null,
  ): Promise<boolean>;
}

/** Job kind for one firing of a Schedule. Job id: `schedule.run:<scheduleId>:<fireTimeUtc>`. */
export const RUN_JOB = "schedule.run";

/** The deterministic Job id that makes enqueueing a Run exactly-once per Schedule and fire time (epoch ms). */
export const runJobId = (scheduleId: string, fireTime: number): string =>
  `${RUN_JOB}:${scheduleId}:${isoAt(fireTime)}`;

export interface RunPayload {
  readonly userId: string;
  readonly scheduleId: string;
  /** ISO UTC fire time. */
  readonly fireTime: string;
}
