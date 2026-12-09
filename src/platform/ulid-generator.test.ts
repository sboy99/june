import { expect, test } from "bun:test";
import { FakeClock } from "@june/core/index";
import { SystemClock } from "./system-clock.ts";
import { UlidGenerator } from "./ulid-generator.ts";

const ULID_PATTERN = /^[0-9A-HJKMNP-TV-Z]{26}$/;

test("SystemClock returns the current time as a Date", () => {
  const before = Date.now();
  const read = new SystemClock().now();
  expect(read).toBeInstanceOf(Date);
  expect(read.getTime()).toBeGreaterThanOrEqual(before);
  expect(read.getTime()).toBeLessThanOrEqual(Date.now());
});

test("a ULID is 26 Crockford base32 characters", () => {
  const ids = new UlidGenerator(new FakeClock(1_700_000_000_000));
  expect(ids.next()).toMatch(ULID_PATTERN);
});

test("ids created in later milliseconds sort after earlier ones", () => {
  const clock = new FakeClock(1_700_000_000_000);
  const ids = new UlidGenerator(clock);
  const first = ids.next();
  clock.advance(1);
  const second = ids.next();
  clock.advance(60_000);
  const third = ids.next();
  expect([third, first, second].sort()).toEqual([first, second, third]);
});

test("ids created within one millisecond are unique and still sort in creation order", () => {
  const ids = new UlidGenerator(new FakeClock(1_700_000_000_000));
  const created = Array.from({ length: 5000 }, () => ids.next());
  expect(new Set(created).size).toBe(created.length);
  expect([...created].sort()).toEqual(created);
});

test("ids stay ordered when the clock steps backwards", () => {
  const clock = new FakeClock(1_700_000_000_000);
  const ids = new UlidGenerator(clock);
  const first = ids.next();
  clock.set(1_699_999_999_000);
  expect(ids.next() > first).toBe(true);
});

test("the timestamp of a known instant encodes to its known prefix", () => {
  const ids = new UlidGenerator(new FakeClock(0));
  expect(ids.next().slice(0, 10)).toBe("0000000000");
  const later = new UlidGenerator(new FakeClock(1_469_918_176_385));
  expect(later.next().slice(0, 10)).toBe("01ARYZ6S41");
});

test("a trace id is 32 lowercase hex characters and unique", () => {
  const ids = new UlidGenerator(new FakeClock(1_700_000_000_000));
  const a = ids.nextTraceId();
  expect(a).toMatch(/^[0-9a-f]{32}$/);
  expect(ids.nextTraceId()).not.toBe(a);
});
