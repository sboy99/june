/** Five-field cron, read in an IANA timezone, and the limits every Schedule write obeys. */

export const MIN_INTERVAL_MINUTES = 15;
export const MAX_ACTIVE_SCHEDULES = 20;

interface Cron {
  readonly minutes: ReadonlySet<number>;
  readonly hours: ReadonlySet<number>;
  readonly days: ReadonlySet<number>;
  readonly months: ReadonlySet<number>;
  readonly weekdays: ReadonlySet<number>;
  readonly anyDay: boolean;
  readonly anyWeekday: boolean;
}

const MINUTE_MS = 60_000;
const MAX_STEPS = 100_000;
const PART = /^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/;

function field(source: string, low: number, high: number): ReadonlySet<number> | null {
  const values: number[] = [];
  for (const part of source.split(",")) {
    const match = part.match(PART);
    if (!match) return null;
    const [, range = "*", step] = match;
    const [from = low, to] = range === "*" ? [] : range.split("-").map(Number);
    const end = to ?? (range === "*" || step ? high : from);
    const by = Number(step ?? 1);
    if (from < low || end > high || from > end || by < 1) return null;
    for (let value = from; value <= end; value += by) values.push(value);
  }
  return new Set(values);
}

function parse(expression: string): Cron | null {
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 5) return null;
  const [minute = "", hour = "", day = "", month = "", weekday = ""] = fields;
  const minutes = field(minute, 0, 59);
  const hours = field(hour, 0, 23);
  const days = field(day, 1, 31);
  const months = field(month, 1, 12);
  // 7 is Sunday too.
  const weekdays = field(weekday, 0, 7);
  if (!minutes || !hours || !days || !months || !weekdays) return null;
  return {
    minutes,
    hours,
    days,
    months,
    weekdays: new Set([...weekdays].map((value) => value % 7)),
    anyDay: day === "*",
    anyWeekday: weekday === "*",
  };
}

/** When both day fields are restricted, either one matching is enough. */
function dayMatches(cron: Cron, date: Date): boolean {
  const day = cron.days.has(date.getUTCDate());
  const weekday = cron.weekdays.has(date.getUTCDay());
  if (cron.anyDay) return weekday;
  if (cron.anyWeekday) return day;
  return day || weekday;
}

/** The first matching wall-clock time after `from`, both written as if they were UTC. */
function nextWallTime(cron: Cron, from: number): number | null {
  const date = new Date((Math.floor(from / MINUTE_MS) + 1) * MINUTE_MS);
  for (let step = 0; step < MAX_STEPS; step += 1) {
    if (!cron.months.has(date.getUTCMonth() + 1)) {
      date.setUTCMonth(date.getUTCMonth() + 1, 1);
      date.setUTCHours(0, 0, 0, 0);
    } else if (!dayMatches(cron, date)) {
      date.setUTCDate(date.getUTCDate() + 1);
      date.setUTCHours(0, 0, 0, 0);
    } else if (!cron.hours.has(date.getUTCHours())) {
      date.setUTCHours(date.getUTCHours() + 1, 0, 0, 0);
    } else if (!cron.minutes.has(date.getUTCMinutes())) {
      date.setUTCMinutes(date.getUTCMinutes() + 1, 0, 0);
    } else {
      return date.getTime();
    }
  }
  return null;
}

/** How far the zone's wall clock is ahead of UTC at `at`. Null for a zone nobody knows. */
function offsetOf(timezone: string): ((at: number) => number) | null {
  let format: Intl.DateTimeFormat;
  try {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
  } catch {
    return null;
  }
  return (at) => {
    const parts = Object.fromEntries(
      format.formatToParts(at).map((p) => [p.type, Number(p.value)]),
    );
    const { year = 0, month = 1, day = 1, hour = 0, minute = 0, second = 0 } = parts;
    return Date.UTC(year, month - 1, day, hour, minute, second) - Math.floor(at / 1000) * 1000;
  };
}

const DAY_MS = 86_400_000;

/** The instants a wall-clock time names: none when a clock change skips it, two when it repeats. */
function instantsOf(wall: number, offset: (at: number) => number): readonly number[] {
  return [...new Set([offset(wall - DAY_MS), offset(wall + DAY_MS)])]
    .map((shift) => wall - shift)
    .filter((at) => at + offset(at) === wall);
}

/**
 * The first firing after `after` (epoch ms), as June's scheduler counts it: a time of day that a
 * clock change skips does not fire, and one that it repeats fires twice. Null when the expression or
 * zone never fires.
 */
export function nextFire(expression: string, timezone: string, after: number): number | null {
  const cron = parse(expression);
  const offset = offsetOf(timezone);
  if (!cron || !offset) return null;
  // Near a clock going back, a later wall time can come round before an earlier one: start that far
  // back, and read on until no wall time left can beat the best found.
  const repeated = Math.max(0, offset(after - DAY_MS) - offset(after + DAY_MS));
  let best: number | null = null;
  let wall = nextWallTime(cron, after + offset(after) - repeated);
  while (wall !== null && (best === null || wall <= best + offset(best) + repeated)) {
    for (const at of instantsOf(wall, offset)) {
      if (at > after && (best === null || at < best)) best = at;
    }
    wall = nextWallTime(cron, wall);
  }
  return best;
}

/** Consecutive firings read for a gap that is too short; uneven crons show one within a few. */
const GAPS_CHECKED = 60;

/** Whether two firings are closer than the minimum. Read in UTC: a clock change is not a gap. */
function firesTooOften(expression: string, after: number): boolean {
  let previous = nextFire(expression, "UTC", after);
  for (let gap = 0; previous !== null && gap < GAPS_CHECKED; gap += 1) {
    const next = nextFire(expression, "UTC", previous);
    if (next !== null && next - previous < MIN_INTERVAL_MINUTES * MINUTE_MS) return true;
    previous = next;
  }
  return false;
}

/** Why a Schedule cannot fire on `expression`, in words for the user; null when it can. */
export function cronProblem(expression: string, timezone: string, after: number): string | null {
  if (nextFire(expression, timezone, after) === null) {
    return "Not a valid cron. Five fields, like */15 * * * *.";
  }
  if (firesTooOften(expression, after)) {
    return `Too frequent: Schedules must be at least ${MIN_INTERVAL_MINUTES} minutes apart.`;
  }
  return null;
}

const pad = (value: string) => value.padStart(2, "0");

/** A cron expression in words, or itself when there are no short words for it. */
export function describeCron(expression: string): string {
  const [minute = "", hour = "", day, month, weekday] = expression.trim().split(/\s+/);
  const everyDate = day === "*" && month === "*";
  const everyDay = everyDate && weekday === "*";
  if (everyDay && hour === "*" && minute === "*") return "every minute";
  if (everyDay && hour === "*" && minute.startsWith("*/")) return `every ${minute.slice(2)} min`;
  if (!/^\d+$/.test(minute)) return expression;
  if (everyDay && hour === "*") return `hourly at :${pad(minute)}`;
  if (everyDay && hour.startsWith("*/")) return `every ${hour.slice(2)}h at :${pad(minute)}`;
  if (!/^\d+$/.test(hour) || !everyDate) return expression;
  const at = `${pad(hour)}:${pad(minute)}`;
  if (weekday === "*") return `daily at ${at}`;
  if (weekday === "1-5") return `weekdays at ${at}`;
  return expression;
}
