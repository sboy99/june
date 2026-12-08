import { RUN_JOB, runJobId, sha256Hex } from "@june/core";
import type { IAuditLog, IScheduleFirer, IScheduleRepository, RunPayload, Schedule } from "@june/core";
import { nextFireAfter } from "./next-fire.ts";

export const TICK_INTERVAL_MS = 15_000;
/** A missed fire time older than this is skipped, not caught up. */
export const CATCH_UP_GRACE_MS = 60 * 60_000;
export const RUN_MAX_ATTEMPTS = 3;
/** Bounds the walk over missed fire times after a very long downtime. */
const MAX_FIRES_PER_TICK = 10_000;
/** The lease lock that keeps two workers from ticking at once. */
export const TICK_LOCK = "scheduler.tick";

/** A named lease: true when this process may tick now. */
export interface TickLock {
  tryAcquire(): Promise<boolean>;
}

export interface SchedulerDeps {
  readonly schedules: IScheduleRepository;
  readonly firer: IScheduleFirer;
  readonly audit: IAuditLog;
  /** Without a lock every tick runs; the deterministic Job id keeps that safe. */
  readonly lock?: TickLock;
  readonly clock?: () => number;
  readonly newTraceId?: () => string;
  readonly graceMs?: number;
}

interface FireWalk {
  /** Fire times (epoch ms) at or before `now`, oldest first. */
  readonly due: readonly number[];
  /** The first fire time after `now`; null when the cron never fires again or cannot be read. */
  readonly next: number | null;
}

function walkFires(schedule: Schedule, now: number): FireWalk {
  const due: number[] = [];
  let fire: number | null = Date.parse(schedule.nextRunAt);
  while (fire !== null && fire <= now && due.length < MAX_FIRES_PER_TICK) {
    due.push(fire);
    fire = nextFireAfter(schedule.cron, schedule.timezone, fire);
  }
  if (fire !== null && fire <= now) fire = nextFireAfter(schedule.cron, schedule.timezone, now);
  return { due, next: fire };
}

/** Turns due Schedules into Run Jobs. It only inserts Jobs; the Run handler does the work. */
export class Scheduler {
  private readonly clock: () => number;
  private readonly newTraceId: () => string;
  private readonly graceMs: number;

  constructor(private readonly deps: SchedulerDeps) {
    this.clock = deps.clock ?? Date.now;
    this.newTraceId = deps.newTraceId ?? (() => crypto.randomUUID().replaceAll("-", ""));
    this.graceMs = deps.graceMs ?? CATCH_UP_GRACE_MS;
  }

  /** Fires every Schedule due at `now` (epoch ms). Returns how many Run Jobs it queued. */
  async tick(now: number = this.clock()): Promise<number> {
    if (this.deps.lock && !(await this.deps.lock.tryAcquire())) return 0;
    const due = await this.deps.schedules.listDue(new Date(now).toISOString());
    let queued = 0;
    for (const schedule of due) {
      if (await this.fireOne(schedule, now)) queued += 1;
    }
    return queued;
  }

  private async fireOne(schedule: Schedule, now: number): Promise<boolean> {
    const { due, next } = walkFires(schedule, now);
    const latest = due.at(-1);
    if (latest === undefined) return false;
    if (next === null) {
      await this.deps.schedules.setStatus(schedule.userId, schedule.id, "paused");
      await this.audit(schedule, "schedule.invalid", { scheduleId: schedule.id, cron: schedule.cron });
      return false;
    }
    const runLatest = now - latest <= this.graceMs;
    const skipped = runLatest ? due.slice(0, -1) : due;
    const payload: RunPayload = {
      userId: schedule.userId,
      scheduleId: schedule.id,
      fireTime: new Date(latest).toISOString(),
    };
    // Past the grace window the Schedule still advances, with no Job.
    const job = runLatest
      ? {
          id: runJobId(schedule.id, latest),
          kind: RUN_JOB,
          payload: JSON.stringify(payload),
          maxAttempts: RUN_MAX_ATTEMPTS,
          runAt: now,
          now,
        }
      : null;
    const fired = await this.deps.firer.fire(schedule.id, schedule.nextRunAt, new Date(next).toISOString(), job);
    if (!fired) return false;
    if (skipped.length > 0) await this.auditMissed(schedule, skipped);
    return runLatest;
  }

  private auditMissed(schedule: Schedule, skipped: readonly number[]): Promise<void> {
    return this.audit(schedule, "schedule.missed", {
      scheduleId: schedule.id,
      skipped: skipped.length,
      first: new Date(skipped[0] ?? 0).toISOString(),
      last: new Date(skipped.at(-1) ?? 0).toISOString(),
    });
  }

  private async audit(schedule: Schedule, action: string, detail: Record<string, unknown>): Promise<void> {
    await this.deps.audit.append({
      envelope: {
        userId: schedule.userId,
        sessionId: schedule.originSessionId,
        traceId: this.newTraceId(),
        principal: "scheduler",
      },
      action,
      payloadHash: await sha256Hex(JSON.stringify(detail)),
      occurredAt: new Date(this.clock()).toISOString(),
    });
  }
}
