/** Turning seeds and requests into the fake's Schedule and Run records. */
import { DEFAULT_TIMEZONE, nextFireAfter, planCron } from "@june/contracts/cron";
import { isPrivateText } from "@june/contracts/private-text";
import {
  MAX_ACTIVE_SCHEDULES,
  type Run,
  runSchema,
  SCHEDULE_LIMIT_MESSAGE,
  SCHEDULE_PRIVATE_MESSAGE,
  type Schedule,
  type ScheduleCreateRequest,
  scheduleName,
  scheduleSchema,
} from "@june/contracts/schedules";
import { JuneError } from "../errors.ts";
import { check } from "./check.ts";
import type { SeedRun, SeedSchedule } from "./seed.ts";

export const iso = (at: number) => new Date(at).toISOString();

export function nextRunAt(cron: string, timezone: string, now: number): string {
  const next = nextFireAfter(cron, timezone, now);
  if (next === null) throw new JuneError("validation", "that cron never fires");
  return iso(next);
}

export function checkedSchedule(fields: Record<string, unknown>): Schedule {
  return check(scheduleSchema, fields, "invalid schedule");
}

export function seededSchedule(seed: SeedSchedule, now: number): Schedule {
  const { sessionId = null, timezone = DEFAULT_TIMEZONE, status = "active" } = seed;
  return checkedSchedule({
    ...seed,
    name: seed.name ?? scheduleName(seed.prompt),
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

type ScheduleText = { readonly name?: string | undefined; readonly prompt?: string | undefined };

/**
 * A Schedule posts what it carries on its own, so it takes no secret or personal detail. Only what
 * differs from `stored` is checked, so a stored Schedule can always be renamed or re-timed.
 */
export function refusePrivate(next: ScheduleText, stored?: Schedule): void {
  const brings = (field: "name" | "prompt") => {
    const text = next[field];
    return text !== undefined && text.trim() !== stored?.[field].trim() && isPrivateText(text);
  };
  if (brings("name") || brings("prompt")) throw refused(SCHEDULE_PRIVATE_MESSAGE);
}

export function refuseCron(cron: string, timezone: string, now: number): void {
  const plan = planCron(cron, timezone, now);
  if (!plan.ok) throw refused(plan.error);
}

/** Holds the cap on active Schedules before one more is made active. */
export function refuseOverLimit(schedules: readonly Schedule[]): void {
  const active = schedules.filter((schedule) => schedule.status === "active").length;
  if (active >= MAX_ACTIVE_SCHEDULES) throw refused(SCHEDULE_LIMIT_MESSAGE);
}

export function newSchedule(
  request: ScheduleCreateRequest,
  { id, now }: { readonly id: string; readonly now: number },
  sessionId: string,
): Schedule {
  const timezone = request.timezone ?? DEFAULT_TIMEZONE;
  const fields = {
    ...request,
    id,
    name: request.name ?? scheduleName(request.prompt),
    sessionId,
    timezone,
    status: "active",
    nextRunAt: nextRunAt(request.cron, timezone, now),
    createdAt: iso(now),
  };
  return checkedSchedule(fields);
}
