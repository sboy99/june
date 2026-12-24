import { expect, test } from "bun:test";

import { nextFireAfter } from "./next-fire.ts";

const at = (iso: string): number => Date.parse(iso);

test("every 15 minutes fires on the next quarter hour", () => {
  expect(nextFireAfter("*/15 * * * *", "UTC", at("2026-03-01T10:07:30Z"))).toBe(
    at("2026-03-01T10:15:00Z"),
  );
});

test("a fire time exactly at the reference is not returned again", () => {
  expect(nextFireAfter("*/15 * * * *", "UTC", at("2026-03-01T10:15:00Z"))).toBe(
    at("2026-03-01T10:30:00Z"),
  );
});

test("daily 09:00 is read in the Schedule's timezone", () => {
  // Asia/Kolkata is UTC+5:30 with no DST: 09:00 local is 03:30 UTC.
  expect(nextFireAfter("0 9 * * *", "Asia/Kolkata", at("2026-03-01T00:00:00Z"))).toBe(
    at("2026-03-01T03:30:00Z"),
  );
});

test("follows DST: 09:00 New York is 14:00 UTC in winter and 13:00 UTC in summer", () => {
  expect(nextFireAfter("0 9 * * *", "America/New_York", at("2026-01-15T00:00:00Z"))).toBe(
    at("2026-01-15T14:00:00Z"),
  );
  expect(nextFireAfter("0 9 * * *", "America/New_York", at("2026-07-15T00:00:00Z"))).toBe(
    at("2026-07-15T13:00:00Z"),
  );
});

test("weekday ranges: Mon-Fri at 08:30 skips the weekend", () => {
  // 2026-03-07 is a Saturday; the next fire is Monday the 9th.
  expect(nextFireAfter("30 8 * * 1-5", "UTC", at("2026-03-07T12:00:00Z"))).toBe(
    at("2026-03-09T08:30:00Z"),
  );
});

test("day-of-month and day-of-week both set means either matches", () => {
  // 1st of the month OR Monday. From Sat 2026-03-07: Monday the 9th comes before April 1st.
  expect(nextFireAfter("0 0 1 * 1", "UTC", at("2026-03-07T12:00:00Z"))).toBe(
    at("2026-03-09T00:00:00Z"),
  );
});

test("a yearly Schedule is found", () => {
  expect(nextFireAfter("0 0 1 1 *", "UTC", at("2026-03-01T00:00:00Z"))).toBe(
    at("2027-01-01T00:00:00Z"),
  );
});

test("7 means Sunday", () => {
  expect(nextFireAfter("0 12 * * 7", "UTC", at("2026-03-01T13:00:00Z"))).toBe(
    at("2026-03-08T12:00:00Z"),
  );
});

test("an invalid expression or timezone returns null", () => {
  expect(nextFireAfter("not a cron", "UTC", 0)).toBeNull();
  expect(nextFireAfter("* * * *", "UTC", 0)).toBeNull();
  expect(nextFireAfter("61 * * * *", "UTC", 0)).toBeNull();
  expect(nextFireAfter("* * * * *", "Mars/Olympus", 0)).toBeNull();
});

// The web app previews next runs with its own parser, which holds to these same times
// (apps/web/src/packages/api/tests/cron-dst.test.ts).
test.each([
  ["30 2 * * *", "Europe/Berlin", "2027-03-27T12:00:00Z", "2027-03-29T00:30:00Z"],
  ["30 2 * * *", "Europe/Berlin", "2027-10-30T12:00:00Z", "2027-10-31T00:30:00Z"],
  ["30 2 * * *", "Europe/Berlin", "2027-10-31T00:30:00Z", "2027-10-31T01:30:00Z"],
  ["*/15 * * * *", "Europe/Berlin", "2027-10-31T00:45:00Z", "2027-10-31T01:00:00Z"],
  ["0 0 * * *", "America/Santiago", "2027-09-04T12:00:00Z", "2027-09-06T03:00:00Z"],
])("around a clock change, %s in %s after %s fires at %s", (cron, timezone, after, next) => {
  expect(nextFireAfter(cron, timezone, at(after))).toBe(at(next));
});

test("finds the gaps of a yearly Schedule without holding up the caller", () => {
  const started = performance.now();

  let fire = at("2026-03-01T00:00:00Z");
  for (let n = 0; n < 61; n++) fire = nextFireAfter("0 7 1 1 *", "Europe/Berlin", fire)!;

  expect(fire).toBe(at("2087-01-01T06:00:00Z"));
  expect(performance.now() - started).toBeLessThan(2000);
});
