import type { RunItem, ScheduleItem } from "./client.ts";

const SHORT_ID_LENGTH = 8;
const MINUTE_LENGTH = 16;

const shortId = (id: string): string => id.slice(0, SHORT_ID_LENGTH);
/** `2030-01-01T08:00:00.000Z` becomes `2030-01-01T08:00Z`. */
const minute = (iso: string): string => `${iso.slice(0, MINUTE_LENGTH)}Z`;

/** Numbered list: `1. [shortid] status cron timezone next <time>: prompt`. */
export function formatSchedules(schedules: readonly ScheduleItem[]): string {
  if (schedules.length === 0) return "No schedules.\n";
  return (
    schedules
      .map(
        (s, i) =>
          `${i + 1}. [${shortId(s.id)}] ${s.status} ${s.cron} ${s.timezone} next ${minute(s.nextRunAt)}: ${s.prompt}`,
      )
      .join("\n") + "\n"
  );
}

/** Numbered list: `1. [shortid] status schedule <shortid> fired <time>[: error]`. */
export function formatRuns(runs: readonly RunItem[]): string {
  if (runs.length === 0) return "No runs.\n";
  return (
    runs
      .map((r, i) => {
        const error = r.error ? `: ${r.error}` : "";
        return `${i + 1}. [${shortId(r.id)}] ${r.status} schedule ${shortId(r.scheduleId)} fired ${minute(r.fireTime)}${error}`;
      })
      .join("\n") + "\n"
  );
}

/** Maps what the person typed (a short id, or any unique prefix, or the full id) to a full Schedule id. */
export function resolveScheduleId(
  schedules: readonly ScheduleItem[],
  typed: string,
): string | { readonly error: string } {
  const matches = schedules.filter((s) => s.id.startsWith(typed));
  const [only] = matches;
  if (only && matches.length === 1) return only.id;
  if (matches.length > 1)
    return { error: `More than one schedule starts with ${typed}. Use more characters.` };
  return { error: `No schedule with id ${typed}.` };
}
