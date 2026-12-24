/** Turning seeds and requests into the fake's Schedule and Run records. */
import {
  type Run,
  runSchema,
  type Schedule,
  type ScheduleCreateRequest,
  scheduleSchema,
} from "@june/contracts/schedules";
import { cronProblem, MAX_ACTIVE_SCHEDULES, nextFire } from "../cron.ts";
import { JuneError } from "../errors.ts";
import { looksSecret } from "../secrets.ts";
import { check } from "./check.ts";
import { nameOf } from "./fire.ts";
import type { SeedRun, SeedSchedule } from "./seed.ts";

export const iso = (at: number) => new Date(at).toISOString();

export function nextRunAt(cron: string, timezone: string, now: number): string {
  const next = nextFire(cron, timezone, now);
  if (next === null) throw new JuneError("validation", "that cron never fires");
  return iso(next);
}

export function checkedSchedule(fields: Record<string, unknown>): Schedule {
  return check(scheduleSchema, fields, "invalid schedule");
}

export function seededSchedule(seed: SeedSchedule, now: number): Schedule {
  const { sessionId = null, timezone = "UTC", status = "active" } = seed;
  return checkedSchedule({
    ...seed,
    name: seed.name ?? nameOf(seed.prompt),
    sessionId,
    timezone,
    status,
    nextRunAt: nextRunAt(seed.cron, timezone, now),
    createdAt: iso(now),
  });
}

export function seededRun(seed: SeedRun, now: number): Run {
  const startedAt = seed.startedAt ?? iso(now);
  const run = {
    sessionId: `${seed.id}-session`,
    error: null,
    ...seed,
    startedAt,
    fireTime: startedAt,
    finishedAt: seed.status === "running" ? null : startedAt,
  };
  return check(runSchema, run, "invalid seed");
}

const refused = (reason: string) => new JuneError("validation", reason, { status: 422 });

/** A Schedule posts what it carries on its own, so it carries no secret. */
export function refuseSecrets({ name, prompt }: { name?: string; prompt?: string }): void {
  if (looksSecret(name ?? "") || looksSecret(prompt ?? "")) {
    throw refused("Schedules can't carry secrets.");
  }
}

export function refuseCron(cron: string, timezone: string, now: number): void {
  const problem = cronProblem(cron, timezone, now);
  if (problem) throw refused(problem);
}

/** Holds the cap on active Schedules before one more is made active. */
export function refuseOverLimit(schedules: readonly Schedule[]): void {
  const active = schedules.filter((schedule) => schedule.status === "active").length;
  if (active >= MAX_ACTIVE_SCHEDULES) {
    throw refused(
      `Schedule limit reached: ${MAX_ACTIVE_SCHEDULES} active Schedules. Delete or pause one first.`,
    );
  }
}

export function newSchedule(
  request: ScheduleCreateRequest,
  { id, now }: { readonly id: string; readonly now: number },
  sessionId: string,
): Schedule {
  const timezone = request.timezone ?? "UTC";
  const fields = {
    ...request,
    id,
    name: request.name ?? nameOf(request.prompt),
    sessionId,
    timezone,
    status: "active",
    nextRunAt: nextRunAt(request.cron, timezone, now),
    createdAt: iso(now),
  };
  return checkedSchedule(fields);
}
