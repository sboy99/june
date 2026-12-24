/**
 * The cron rules of a Schedule, written once: parsing, the next fire time, the minimum interval and
 * the words for each refusal. June's scheduler, its API, the `cronjob` tool and the web app all ask.
 */
import { MIN_INTERVAL_MINUTES, SCHEDULE_TOO_FREQUENT_MESSAGE } from "./schedules.ts";

/** The timezone a cron is read in when none is named. */
export const DEFAULT_TIMEZONE = "UTC";

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
/** Longest search: a Feb 29 Schedule needs up to 8 years across a missing leap day. */
const MAX_SEARCH_MS = 9 * 366 * DAY_MS;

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

type LocalDate = Pick<LocalTime, "month" | "day" | "weekday">;

/** Standard cron rule: when both day fields are restricted, either one matching is enough. */
function dayMatches(cron: ParsedCron, date: LocalDate): boolean {
  if (!cron.months.has(date.month)) return false;
  const dayOfMonth = cron.days.has(date.day);
  const dayOfWeek = cron.weekdays.has(date.weekday);
  if (cron.anyDay) return dayOfWeek;
  if (cron.anyWeekday) return dayOfMonth;
  return dayOfMonth || dayOfWeek;
}

type Read = (ms: number) => LocalTime;

/** What the local clock shows at `at`, written as if it were UTC, so clock times can be subtracted. */
function wallTime(local: LocalTime, at: number): number {
  const utc = new Date(at);
  // Near New Year the local year is one off the UTC year.
  const yearShift = Math.round((utc.getUTCMonth() + 1 - local.month) / 12);
  const year = utc.getUTCFullYear() + yearShift;
  return Date.UTC(year, local.month - 1, local.day, local.hour, local.minute);
}

/** `t` moved on by the clock time from `from` to `to`, if the local clock then shows `to`. */
function straightTo(read: Read, t: number, from: number, to: number): number | null {
  const at = t + (to - from);
  return wallTime(read(at), at) === to ? at : null;
}

/** As `straightTo`, then once more allowing for a clock change on the way. */
function acrossTo(read: Read, t: number, from: number, to: number): number | null {
  const at = t + (to - from);
  const shown = wallTime(read(at), at);
  if (shown === to) return at;
  const corrected = at + (to - shown);
  return corrected > t && wallTime(read(corrected), corrected) === to ? corrected : null;
}

/** Midnight (as a wall time) of the first matching date after `today`, or null if none is in reach. */
function nextMatchingDate(cron: ParsedCron, today: number): number | null {
  let date = today + DAY_MS;
  while (date <= today + MAX_SEARCH_MS) {
    const utc = new Date(date);
    const month = utc.getUTCMonth() + 1;
    const day = utc.getUTCDate();
    if (dayMatches(cron, { month, day, weekday: utc.getUTCDay() })) return date;
    date = cron.months.has(month) ? date + DAY_MS : Date.UTC(utc.getUTCFullYear(), month, 1);
  }
  return null;
}

/** Where to look next from a time whose date does not match, or null when no date ever will. */
function pastDay(cron: ParsedCron, read: Read, t: number, local: LocalTime): number | null {
  const now = wallTime(local, t);
  const today = now - (local.hour * 60 + local.minute) * MINUTE_MS;
  const date = nextMatchingDate(cron, today);
  if (date === null) return null;
  // Aim a day short: a clock change can repeat the first minutes of a date.
  const dayBefore = date - DAY_MS;
  const jump = dayBefore > today ? acrossTo(read, t, now, dayBefore) : null;
  if (jump !== null) return jump;
  const toMidnight = 24 * 60 - (local.hour * 60 + local.minute);
  // Stop one hour short of midnight to stay safe across DST changes, then close in by quarters.
  const step = toMidnight > 60 ? toMidnight - 60 : Math.min(toMidnight, 15);
  return t + Math.max(1, step) * MINUTE_MS;
}

/** Where to look next from a matching date at an hour that does not match. */
function pastHour(cron: ParsedCron, read: Read, t: number, local: LocalTime): number {
  const later = [...cron.hours].filter((hour) => hour > local.hour);
  const hours = (later.length > 0 ? Math.min(...later) : 24) - local.hour;
  const now = wallTime(local, t);
  // A clock change on the way can repeat times that match, so only an unbroken stretch is jumped.
  const jump = straightTo(read, t, now, now + (hours * 60 - local.minute) * MINUTE_MS);
  return jump ?? t + (60 - local.minute) * MINUTE_MS;
}

/** Where to look next from a matching hour at a minute that does not match. */
function pastMinute(cron: ParsedCron, read: Read, t: number, local: LocalTime): number {
  const later = [...cron.minutes].filter((minute) => minute > local.minute);
  const target = later.length > 0 ? Math.min(...later) : 60;
  const jump = t + (target - local.minute) * MINUTE_MS;
  // A clock change of part of an hour moves the minute hand: then go one minute at a time.
  return read(jump).minute === target % 60 ? jump : t + MINUTE_MS;
}

/** The first matching minute strictly after `afterMs`, or null within the search limit. */
function search(cron: ParsedCron, read: Read, afterMs: number): number | null {
  const limit = afterMs + MAX_SEARCH_MS;
  let t: number | null = (Math.floor(afterMs / MINUTE_MS) + 1) * MINUTE_MS;
  while (t !== null && t <= limit) {
    const local: LocalTime = read(t);
    if (!dayMatches(cron, local)) t = pastDay(cron, read, t, local);
    else if (!cron.hours.has(local.hour)) t = pastHour(cron, read, t, local);
    else if (!cron.minutes.has(local.minute)) t = pastMinute(cron, read, t, local);
    else return t;
  }
  return null;
}

/**
 * The first fire time strictly after `afterMs` (epoch ms) for a 5-field cron expression read in an
 * IANA timezone, or null when the expression or timezone is invalid or never fires.
 * Jumps over non-matching dates, hours and minutes. A local time that DST skips does not fire; one it
 * repeats fires twice.
 */
export function nextFireAfter(
  expression: string,
  timezone: string,
  afterMs: number,
): number | null {
  const cron = parseCron(expression);
  const read = localTimeReader(timezone);
  return cron && read ? search(cron, read, afterMs) : null;
}

const MIN_INTERVAL_MS = MIN_INTERVAL_MINUTES * MINUTE_MS;
/** Consecutive fires inspected for a too-short gap; uneven crons (`0,10 * * * *`) show it within a few. */
const GAPS_CHECKED = 60;

export type CronPlan =
  | { readonly ok: true; readonly nextRunAt: string }
  | { readonly ok: false; readonly error: string };

function firesTooOften(cron: ParsedCron, read: Read, first: number): boolean {
  let previous = first;
  for (let i = 0; i < GAPS_CHECKED; i++) {
    const next = search(cron, read, previous);
    if (next === null) return false;
    if (next - previous < MIN_INTERVAL_MS) return true;
    previous = next;
  }
  return false;
}

/** Checks a cron and timezone and names the first fire after `nowMs`, or says why it is refused. */
export function planCron(cron: string, timezone: string, nowMs: number): CronPlan {
  const read = localTimeReader(timezone);
  if (!read) {
    return {
      ok: false,
      error: `Invalid timezone "${timezone}": use an IANA name such as Europe/Paris.`,
    };
  }
  const parsed = parseCron(cron);
  const next = parsed && search(parsed, read, nowMs);
  if (parsed === null || next === null) {
    return {
      ok: false,
      error: `Invalid cron expression "${cron}": use 5 fields, minute hour day month weekday.`,
    };
  }
  if (firesTooOften(parsed, read, next)) {
    return { ok: false, error: SCHEDULE_TOO_FREQUENT_MESSAGE };
  }
  return { ok: true, nextRunAt: new Date(next).toISOString() };
}
