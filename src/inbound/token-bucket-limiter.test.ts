import { expect, test } from "bun:test";

import { fakeClock } from "@june/core";

import { TokenBucketLimiter } from "./token-bucket-limiter.ts";

const limits = { perMinute: 30, burst: 10 };

test("allows a burst of 10 requests at once and refuses the 11th", () => {
  const limiter = new TokenBucketLimiter(limits, fakeClock(0));

  const results = Array.from({ length: 11 }, () => limiter.take("u1"));

  expect(results.slice(0, 10).every((r) => r.allowed)).toBe(true);
  expect(results[10]).toEqual({ allowed: false, retryAfterSeconds: 2 });
});

test("refills at the per-minute rate, so one request is allowed again after 2 seconds", () => {
  const clock = fakeClock(0);
  const limiter = new TokenBucketLimiter(limits, clock);
  for (let i = 0; i < 10; i++) limiter.take("u1");

  clock.advance(1_000);
  const tooSoon = limiter.take("u1");
  clock.advance(1_000);
  const afterTwoSeconds = limiter.take("u1");

  expect(tooSoon.allowed).toBe(false);
  expect(afterTwoSeconds.allowed).toBe(true);
});

test("never refills past the burst", () => {
  const clock = fakeClock(0);
  const limiter = new TokenBucketLimiter(limits, clock);
  limiter.take("u1");

  clock.advance(60 * 60_000);
  const results = Array.from({ length: 11 }, () => limiter.take("u1"));

  expect(results.filter((r) => r.allowed)).toHaveLength(10);
});

test("keeps a separate bucket per user", () => {
  const limiter = new TokenBucketLimiter(limits, fakeClock(0));
  for (let i = 0; i < 10; i++) limiter.take("u1");

  expect(limiter.take("u1").allowed).toBe(false);
  expect(limiter.take("u2").allowed).toBe(true);
});
