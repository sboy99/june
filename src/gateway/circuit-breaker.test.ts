import { expect, test } from "bun:test";

import { fakeClock } from "@june/core";

import { type BreakerState, CircuitBreaker } from "./circuit-breaker.ts";

const OPTIONS = { failureThreshold: 3, cooldownMs: 30_000 };

function harness() {
  const clock = fakeClock();
  const transitions: string[] = [];
  const breaker = new CircuitBreaker(OPTIONS, clock, (from: BreakerState, to: BreakerState) =>
    transitions.push(`${from}>${to}`),
  );
  return { clock, transitions, breaker };
}

test("opens after the third consecutive failure and refuses calls", () => {
  const { breaker, transitions } = harness();
  for (let i = 0; i < 3; i++) {
    expect(breaker.tryAcquire()).toBe(true);
    breaker.recordFailure();
  }
  expect(breaker.tryAcquire()).toBe(false);
  expect(transitions).toEqual(["closed>open"]);
});

test("a success resets the consecutive failure count", () => {
  const { breaker } = harness();
  breaker.recordFailure();
  breaker.recordFailure();
  breaker.recordSuccess();
  breaker.recordFailure();
  breaker.recordFailure();
  expect(breaker.tryAcquire()).toBe(true);
});

test("after the cooldown exactly one probe is let through, and a successful probe closes it", () => {
  const { breaker, clock, transitions } = harness();
  for (let i = 0; i < 3; i++) breaker.recordFailure();
  clock.advance(29_999);
  expect(breaker.tryAcquire()).toBe(false);
  clock.advance(1);
  expect(breaker.tryAcquire()).toBe(true);
  expect(breaker.tryAcquire()).toBe(false);
  breaker.recordSuccess();
  expect(breaker.tryAcquire()).toBe(true);
  expect(transitions).toEqual(["closed>open", "open>half_open", "half_open>closed"]);
});

test("a failed probe reopens it for a full cooldown", () => {
  const { breaker, clock, transitions } = harness();
  for (let i = 0; i < 3; i++) breaker.recordFailure();
  clock.advance(30_000);
  expect(breaker.tryAcquire()).toBe(true);
  breaker.recordFailure();
  clock.advance(29_999);
  expect(breaker.tryAcquire()).toBe(false);
  clock.advance(1);
  expect(breaker.tryAcquire()).toBe(true);
  expect(transitions).toEqual([
    "closed>open",
    "open>half_open",
    "half_open>open",
    "open>half_open",
  ]);
});

test("a probe released without a verdict lets the next call probe", () => {
  const { breaker, clock } = harness();
  for (let i = 0; i < 3; i++) breaker.recordFailure();
  clock.advance(30_000);
  expect(breaker.tryAcquire()).toBe(true);
  breaker.release();
  expect(breaker.tryAcquire()).toBe(true);
});
