/** Turning seeds and requests into the fake's Schedule and Run records. */
import {
  type Run,
  runSchema,
  type Schedule,
  type ScheduleCreateRequest,
  scheduleCreateRequestSchema,
  scheduleSchema,
} from "@june/contracts/schedules";
import { JuneError } from "../errors.ts";
import { looksSecret } from "../secrets.ts";
import { check } from "./check.ts";
import { nextFire } from "./cron.ts";
import { nameOf } from "./fire.ts";
import type { SeedRun, SeedSchedule } from "./seed.ts";

/** A Schedule, and the Session its results are delivered into. */
export interface ScheduleRecord extends Schedule {
  readonly originSessionId: string | undefined;
}

export const iso = (at: number) => new Date(at).toISOString();

export const toSchedule = ({ originSessionId: _, ...schedule }: ScheduleRecord): Schedule =>
  schedule;

export function nextRunAt(cron: string, timezone: string, now: number): string {
  const next = nextFire(cron, timezone, now);
  if (next === null) throw new JuneError("validation", "that cron never fires");
  return iso(next);
}

export function scheduleRecord(
  fields: Record<string, unknown>,
  originSessionId: string | undefined,
): ScheduleRecord {
  const named = {
    name: nameOf(String(fields.prompt)),
    ...fields,
    sessionId: originSessionId ?? null,
  };
  return { ...check(scheduleSchema, named, "invalid schedule"), originSessionId };
}

export function seededSchedule(seed: SeedSchedule, now: number): ScheduleRecord {
  const { sessionId, timezone = "UTC", status = "active", ...rest } = seed;
  const next = nextRunAt(seed.cron, timezone, now);
  const fields = { ...rest, timezone, status, nextRunAt: next, createdAt: iso(now) };
  return scheduleRecord(fields, sessionId);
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
): ScheduleRecord {
  const request = check(scheduleCreateRequestSchema, input, "invalid schedule");
  if (looksSecret(request.prompt)) {
    throw new JuneError("validation", "Schedules can't carry secrets.", { status: 422 });
  }
  const timezone = request.timezone ?? "UTC";
  const fields = {
    ...request,
    id,
    timezone,
    status: "active",
    nextRunAt: nextRunAt(request.cron, timezone, now),
    createdAt: iso(now),
  };
  return scheduleRecord(fields, request.sessionId ?? originSessionId);
}
