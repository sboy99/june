import { expect, test } from "vitest";
import { nextFire } from "../cron.ts";

// The server's parser is pinned to the same times (src/scheduler/next-fire.test.ts).
test.each([
  ["30 2 * * *", "Europe/Berlin", "2027-03-27T12:00:00Z", "2027-03-29T00:30:00Z"],
  ["30 2 * * *", "Europe/Berlin", "2027-10-30T12:00:00Z", "2027-10-31T00:30:00Z"],
  ["30 2 * * *", "Europe/Berlin", "2027-10-31T00:30:00Z", "2027-10-31T01:30:00Z"],
  ["*/15 * * * *", "Europe/Berlin", "2027-10-31T00:45:00Z", "2027-10-31T01:00:00Z"],
  ["0 0 * * *", "America/Santiago", "2027-09-04T12:00:00Z", "2027-09-06T03:00:00Z"],
])("around a clock change, %s in %s after %s fires at %s", (cron, timezone, after, next) => {
  expect(nextFire(cron, timezone, Date.parse(after))).toBe(Date.parse(next));
});
