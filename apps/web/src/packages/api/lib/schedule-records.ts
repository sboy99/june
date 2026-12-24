/** Turning seeds and requests into the fake's Schedule and Run records. */
import {
  type Run,
  runSchema,
  type Schedule,
  type ScheduleCreateRequest,
  scheduleCreateRequestSchema,
  scheduleSchema,
} from "@june/contracts/schedules";
import { nextFire } from "../cron.ts";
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

export function newSchedule(
  input: ScheduleCreateRequest,
  { id, now }: { readonly id: string; readonly now: number },
  originSessionId: string | undefined,
): Schedule {
  const request = check(scheduleCreateRequestSchema, input, "invalid schedule");
  if (looksSecret(request.prompt)) {
    throw new JuneError("validation", "Schedules can't carry secrets.", { status: 422 });
  }
  const timezone = request.timezone ?? "UTC";
  const fields = {
    ...request,
    id,
    name: request.name ?? nameOf(request.prompt),
    sessionId: request.sessionId ?? originSessionId ?? null,
    timezone,
    status: "active",
    nextRunAt: nextRunAt(request.cron, timezone, now),
    createdAt: iso(now),
  };
  return checkedSchedule(fields);
}
