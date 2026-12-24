/**
 * The cron rules of a Schedule, written once: parsing, the next fire time, the minimum interval and
 * the words for each refusal. June's scheduler, its API, the `cronjob` tool and the web app all ask.
 */
import { MIN_INTERVAL_MINUTES, SCHEDULE_TOO_FREQUENT_MESSAGE } from "./schedules.ts";

/** The timezone a cron is read in when none is named. */
export const DEFAULT_TIMEZONE = "UTC";

const MINUTE_MS = 60_000;
/** Longest search: a Feb 29 Schedule needs up to 8 years across a missing leap day. */
const MAX_SEARCH_MS = 9 * 366 * 24 * 60 * MINUTE_MS;

interface Field {
  readonly min: number;
  readonly max: number;
}

const FIELDS: readonly Field[] = [
  { min: 0, max: 59 }, // minute
  { min: 0, max: 23 }, // hour
  { min: 1, max: 31 }, // day of month
  { min: 1, max: 12 }, // month
  { min: 0, max: 7 }, // day of week, 7 is Sunday
];

interface ParsedCron {
  readonly minutes: ReadonlySet<number>;
  readonly hours: ReadonlySet<number>;
  readonly days: ReadonlySet<number>;
  readonly months: ReadonlySet<number>;
  readonly weekdays: ReadonlySet<number>;
  readonly anyDay: boolean;
  readonly anyWeekday: boolean;
}

const INTEGER = /^\d+$/;

function parseNumber(text: string, field: Field): number | null {
  if (!INTEGER.test(text)) return null;
  const value = Number(text);
  return value >= field.min && value <= field.max ? value : null;
}

function parsePart(part: string, field: Field): number[] | null {
  const [range = "", stepText, ...extra] = part.split("/");
  if (extra.length > 0) return null;
  const step = stepText === undefined ? 1 : Number(stepText);
  if (!Number.isInteger(step) || step < 1) return null;
  let from: number | null;
  let to: number | null;
  if (range === "*") {
    [from, to] = [field.min, field.max];
  } else if (range.includes("-")) {
    const [a = "", b = "", ...rest] = range.split("-");
    if (rest.length > 0) return null;
    [from, to] = [parseNumber(a, field), parseNumber(b, field)];
  } else {
    from = parseNumber(range, field);
    to = stepText === undefined ? from : field.max;
  }
  if (from === null || to === null || from > to) return null;
  const values: number[] = [];
  for (let value = from; value <= to; value += step) values.push(value);
  return values;
}

function parseField(text: string, field: Field): Set<number> | null {
  const values = new Set<number>();
  for (const part of text.split(",")) {
    const parsed = parsePart(part, field);
    if (parsed === null) return null;
    for (const value of parsed) values.add(value);
  }
  return values;
}

function parseCron(expression: string): ParsedCron | null {
  const parts = expression.trim().split(/\s+/);
  if (parts.length !== FIELDS.length) return null;
  const sets = parts.map((part, index) => parseField(part, FIELDS[index] as Field));
  const [minutes, hours, days, months, rawWeekdays] = sets;
  if (!minutes || !hours || !days || !months || !rawWeekdays) return null;
  const weekdays = new Set([...rawWeekdays].map((day) => day % 7));
  return {
    minutes,
    hours,
    days,
    months,
    weekdays,
    anyDay: parts[2] === "*",
    anyWeekday: parts[4] === "*",
  };
}

interface LocalTime {
  readonly month: number;
  readonly day: number;
  readonly weekday: number;
  readonly hour: number;
  readonly minute: number;
}

const WEEKDAYS: Readonly<Record<string, number>> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

function localTimeReader(timezone: string): ((ms: number) => LocalTime) | null {
  let format: Intl.DateTimeFormat;
  try {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      hourCycle: "h23",
      month: "numeric",
      day: "numeric",
      weekday: "short",
      hour: "numeric",
      minute: "numeric",
    });
  } catch {
    return null;
  }
  return (ms) => {
    // One formatting per read: it is by far the most costly step of a search.
    const parts = format.formatToParts(ms);
    const part = (type: string): string => parts.find((p) => p.type === type)?.value ?? "";
    return {
      month: Number(part("month")),
      day: Number(part("day")),
      weekday: WEEKDAYS[part("weekday")] ?? 0,
      hour: Number(part("hour")),
      minute: Number(part("minute")),
    };
  };
}

/** How many minutes to move on from a time whose day does not match. */
function minutesPastDay(cron: ParsedCron, local: LocalTime): number {
  const toMidnight = 24 * 60 - (local.hour * 60 + local.minute);
  // In a month that does not match, skip to near its end; every month has the 27th.
  const wholeDays = cron.months.has(local.month) ? 0 : Math.max(0, 27 - local.day);
  // Stop one hour short of midnight to stay safe across DST changes, then close in by quarters.
  const step = toMidnight > 60 ? toMidnight - 60 : Math.min(toMidnight, 15);
  return wholeDays * 24 * 60 + Math.max(1, step);
}

/** Standard cron rule: when both day fields are restricted, either one matching is enough. */
function dayMatches(cron: ParsedCron, local: LocalTime): boolean {
  if (!cron.months.has(local.month)) return false;
  const dayOfMonth = cron.days.has(local.day);
  const dayOfWeek = cron.weekdays.has(local.weekday);
  if (cron.anyDay) return dayOfWeek;
  if (cron.anyWeekday) return dayOfMonth;
  return dayOfMonth || dayOfWeek;
}

/**
 * The first fire time strictly after `afterMs` (epoch ms) for a 5-field cron expression read in an
 * IANA timezone, or null when the expression or timezone is invalid or never fires.
 * Scans in UTC minutes and skips whole non-matching hours and days. A local time that DST skips does
 * not fire; one it repeats fires twice.
 */
export function nextFireAfter(
  expression: string,
  timezone: string,
  afterMs: number,
): number | null {
  const cron = parseCron(expression);
  const read = localTimeReader(timezone);
  if (!cron || !read) return null;
  const limit = afterMs + MAX_SEARCH_MS;
  let t = (Math.floor(afterMs / MINUTE_MS) + 1) * MINUTE_MS;
  while (t <= limit) {
    const local = read(t);
    if (!dayMatches(cron, local)) {
      t += minutesPastDay(cron, local) * MINUTE_MS;
    } else if (!cron.hours.has(local.hour)) {
      t += (60 - local.minute) * MINUTE_MS;
    } else if (!cron.minutes.has(local.minute)) {
      t += MINUTE_MS;
    } else {
      return t;
    }
  }
  return null;
}

const MIN_INTERVAL_MS = MIN_INTERVAL_MINUTES * MINUTE_MS;
/** Consecutive fires inspected for a too-short gap; uneven crons (`0,10 * * * *`) show it within a few. */
const GAPS_CHECKED = 60;

export type CronPlan =
  | { readonly ok: true; readonly nextRunAt: string }
  | { readonly ok: false; readonly error: string };

function isValidTimezone(timezone: string): boolean {
  return localTimeReader(timezone) !== null;
}

function firesTooOften(cron: string, timezone: string, first: number): boolean {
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
export function planCron(cron: string, timezone: string, nowMs: number): CronPlan {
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
  if (firesTooOften(cron, timezone, next)) {
    return { ok: false, error: SCHEDULE_TOO_FREQUENT_MESSAGE };
  }
  return { ok: true, nextRunAt: new Date(next).toISOString() };
}
