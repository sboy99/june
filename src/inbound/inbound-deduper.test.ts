import { expect, test } from "bun:test";

import { fakeClock } from "@june/core";

import { InboundDeduper } from "./inbound-deduper.ts";
import { FakeIdempotencyStore } from "./test-fakes.ts";

const TTL_MS = 24 * 60 * 60 * 1000;

function setup() {
  const clock = fakeClock(1_000_000);
  const deduper = new InboundDeduper(new FakeIdempotencyStore(), clock, { ttlMs: TTL_MS });
  return { deduper, clock };
}

test("a new key is fresh, and the same key while it runs is running", async () => {
  const { deduper } = setup();

  const first = await deduper.begin("u1", "k1", "s1");
  const second = await deduper.begin("u1", "k1", "s1");

  expect(first).toEqual({ kind: "fresh" });
  expect(second).toEqual({ kind: "running" });
});

test("once finished with a Turn, the same key replays that Turn", async () => {
  const { deduper } = setup();
  await deduper.begin("u1", "k1", "s1");
  await deduper.finish("u1", "k1", "turn-1");

  expect(await deduper.begin("u1", "k1", "s1")).toEqual({
    kind: "replay",
    sessionId: "s1",
    turnId: "turn-1",
  });
});

test("finishing with no Turn frees the key for a retry", async () => {
  const { deduper } = setup();
  await deduper.begin("u1", "k1", "s1");
  await deduper.finish("u1", "k1", undefined);

  expect(await deduper.begin("u1", "k1", "s1")).toEqual({ kind: "fresh" });
});

test("a key expires after the TTL", async () => {
  const { deduper, clock } = setup();
  await deduper.begin("u1", "k1", "s1");
  await deduper.finish("u1", "k1", "turn-1");

  clock.advance(TTL_MS);

  expect(await deduper.begin("u1", "k1", "s1")).toEqual({ kind: "fresh" });
});

test("prune drops entries older than the TTL and keeps newer ones", async () => {
  const { deduper, clock } = setup();
  await deduper.begin("u1", "old", "s1");
  clock.advance(TTL_MS - 1);
  await deduper.begin("u1", "new", "s1");
  clock.advance(2);

  const pruned = await deduper.prune();

  expect(pruned).toBe(1);
  expect((await deduper.begin("u1", "new", "s1")).kind).toBe("running");
});
