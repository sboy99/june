/** The limits every Schedule write obeys, whether the `cronjob` tool or the HTTP API asked. */
import { isoAt } from "@june/core";

export const MAX_ACTIVE_SCHEDULES = 20;
export const MIN_INTERVAL_MINUTES = 15;
export const DEFAULT_TIMEZONE = "UTC";
export const SCHEDULE_LIMIT_MESSAGE = `Schedule limit reached: ${MAX_ACTIVE_SCHEDULES} active Schedules. Delete or pause one first.`;
const MIN_INTERVAL_MS = MIN_INTERVAL_MINUTES * 60_000;
/** Consecutive fires inspected for a too-short gap; uneven crons (`0,10 * * * *`) show it within a few. */
const GAPS_CHECKED = 60;

/** `nextFireAfter` from `src/scheduler`; injected because a module imports only core. Null when invalid. */
export type NextFireAfter = (cron: string, timezone: string, afterMs: number) => number | null;

export type CronPlan =
  | { readonly ok: true; readonly nextRunAt: string }
  | { readonly ok: false; readonly error: string };

function isValidTimezone(timezone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}

function firesTooOften(
  first: number,
  cron: string,
  timezone: string,
  nextFireAfter: NextFireAfter,
): boolean {
  let previous = first;
  for (let i = 0; i < GAPS_CHECKED; i++) {
    const next = nextFireAfter(cron, timezone, previous);
    if (next === null) return false;
    if (next - previous < MIN_INTERVAL_MS) return true;
    previous = next;
  }
  return false;
}

/** Checks a cron and timezone and names the first fire after `nowMs`, or says why it is refused. */
export function planCron(
  cron: string,
  timezone: string,
  nowMs: number,
  nextFireAfter: NextFireAfter,
): CronPlan {
  if (!isValidTimezone(timezone)) {
    return {
      ok: false,
      error: `Invalid timezone "${timezone}": use an IANA name such as Europe/Paris.`,
    };
  }
  const next = nextFireAfter(cron, timezone, nowMs);
  if (next === null) {
    return {
      ok: false,
      error: `Invalid cron expression "${cron}": use 5 fields, minute hour day month weekday.`,
    };
  }
  if (firesTooOften(next, cron, timezone, nextFireAfter)) {
    return {
      ok: false,
      error: `Too frequent: Schedules must be at least ${MIN_INTERVAL_MINUTES} minutes apart.`,
    };
  }
  return { ok: true, nextRunAt: isoAt(next) };
}
