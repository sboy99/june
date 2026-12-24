import { expect, test } from "bun:test";

import { nextFireAfter, planCron } from "@june/contracts/cron";
import { SCHEDULE_TOO_FREQUENT_MESSAGE } from "@june/contracts/schedules";

const at = (iso: string): number => Date.parse(iso);

// June fires from this function and the web app previews from it: one table holds both.
test.each([
  ["*/15 * * * *", "UTC", "2026-03-01T10:07:30Z", "2026-03-01T10:15:00Z"],
  // A fire time exactly at the reference is not returned again.
  ["*/15 * * * *", "UTC", "2026-03-01T10:15:00Z", "2026-03-01T10:30:00Z"],
  ["0 9 * * *", "Asia/Kolkata", "2026-03-01T00:00:00Z", "2026-03-01T03:30:00Z"],
  ["0 9 * * *", "America/New_York", "2026-01-15T00:00:00Z", "2026-01-15T14:00:00Z"],
  ["0 9 * * *", "America/New_York", "2026-07-15T00:00:00Z", "2026-07-15T13:00:00Z"],
  // Saturday: Mon-Fri fires next on Monday.
  ["30 8 * * 1-5", "UTC", "2026-03-07T12:00:00Z", "2026-03-09T08:30:00Z"],
  // Day of month and day of week both set: either matches.
  ["0 0 1 * 1", "UTC", "2026-03-07T12:00:00Z", "2026-03-09T00:00:00Z"],
  ["0 0 1 1 *", "UTC", "2026-03-01T00:00:00Z", "2027-01-01T00:00:00Z"],
  // 7 is Sunday.
  ["0 12 * * 7", "UTC", "2026-03-01T13:00:00Z", "2026-03-08T12:00:00Z"],
  // Clock changes: a skipped local time does not fire, a repeated one fires twice.
  ["30 2 * * *", "Europe/Berlin", "2027-03-27T12:00:00Z", "2027-03-29T00:30:00Z"],
  ["30 2 * * *", "Europe/Berlin", "2027-10-30T12:00:00Z", "2027-10-31T00:30:00Z"],
  ["30 2 * * *", "Europe/Berlin", "2027-10-31T00:30:00Z", "2027-10-31T01:30:00Z"],
  ["*/15 * * * *", "Europe/Berlin", "2027-10-31T00:45:00Z", "2027-10-31T01:00:00Z"],
  ["0 0 * * *", "America/Santiago", "2027-09-04T12:00:00Z", "2027-09-06T03:00:00Z"],
  // Troll's two-hour change repeats the hour before the one the clock was in.
  ["30 1 * * *", "Antarctica/Troll", "2025-10-25T23:30:00Z", "2025-10-26T01:30:00Z"],
])("%s in %s after %s fires at %s", (cron, timezone, after, next) => {
  expect(nextFireAfter(cron, timezone, at(after))).toBe(at(next));
});

test.each([
  ["not a cron", "UTC"],
  ["* * * *", "UTC"],
  ["61 * * * *", "UTC"],
  ["0 0 30 2 *", "UTC"],
  ["* * * * *", "Mars/Olympus"],
])("%s in %s never fires", (cron, timezone) => {
  expect(nextFireAfter(cron, timezone, 0)).toBeNull();
});

test("finds the gaps of a yearly Schedule without holding up the caller", () => {
  const started = performance.now();

  let fire = at("2026-03-01T00:00:00Z");
  for (let n = 0; n < 61; n++) fire = nextFireAfter("0 7 1 1 *", "Europe/Berlin", fire)!;

  expect(fire).toBe(at("2087-01-01T06:00:00Z"));
  expect(performance.now() - started).toBeLessThan(2000);
});

test("previews a leap-day Schedule without holding up the caller", () => {
  // Warm the formatter so the timing holds the search alone.
  planCron("0 0 29 2 *", "Europe/Berlin", 0);
  const started = performance.now();

  const plan = planCron("0 0 29 2 *", "Europe/Berlin", at("2026-03-01T00:00:00Z"));

  expect(plan).toEqual({ ok: true, nextRunAt: "2028-02-28T23:00:00.000Z" });
  expect(performance.now() - started).toBeLessThan(60);
});

test("an acceptable cron names its next run", () => {
  expect(planCron("*/15 * * * *", "UTC", at("2026-03-01T10:07:30Z"))).toEqual({
    ok: true,
    nextRunAt: "2026-03-01T10:15:00.000Z",
  });
});

test.each([
  ["soon", "UTC", 'Invalid cron expression "soon": use 5 fields, minute hour day month weekday.'],
  [
    "0 0 30 2 *",
    "UTC",
    'Invalid cron expression "0 0 30 2 *": use 5 fields, minute hour day month weekday.',
  ],
  [
    "0 9 * * *",
    "Mars/Base",
    'Invalid timezone "Mars/Base": use an IANA name such as Europe/Paris.',
  ],
  ["*/5 * * * *", "UTC", SCHEDULE_TOO_FREQUENT_MESSAGE],
  // Uneven: the first gap is long, a later one is 10 minutes.
  ["0,10 * * * *", "UTC", SCHEDULE_TOO_FREQUENT_MESSAGE],
])("refuses %s in %s, in words for the user", (cron, timezone, error) => {
  expect(planCron(cron, timezone, at("2026-03-01T00:05:00Z"))).toEqual({ ok: false, error });
});

test("the minimum interval is judged on the Schedule's clock", () => {
  // Berlin skips 02:00 to 03:00 on 2027-03-28, so 01:50 and 03:00 are ten minutes apart.
  const cron = "0,50 1,3 * * *";
  const now = at("2027-03-27T12:00:00Z");

  expect(planCron(cron, "UTC", now).ok).toBe(true);
  expect(planCron(cron, "Europe/Berlin", now)).toEqual({
    ok: false,
    error: SCHEDULE_TOO_FREQUENT_MESSAGE,
  });
});
