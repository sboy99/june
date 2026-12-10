import { expect, test } from "bun:test";

import { type EmbeddingVersion, fakeClock } from "@june/core";

import { ActiveVersionCache } from "./active-version-cache.ts";

const V1: EmbeddingVersion = { model: "a", dim: 3 };
const V2: EmbeddingVersion = { model: "b", dim: 3 };

function setup(ttlMs = 1000) {
  let stored: EmbeddingVersion | null = V1;
  let reads = 0;
  const clock = fakeClock(0);
  const cache = new ActiveVersionCache(
    {
      getActiveVersion: async () => {
        reads += 1;
        return stored;
      },
    },
    { ttlMs, clock },
  );
  return {
    cache,
    reads: () => reads,
    store: (v: EmbeddingVersion | null) => (stored = v),
    advance: (ms: number) => clock.advance(ms),
  };
}

test("reads the active version from the repository once within the TTL", async () => {
  const s = setup();

  expect(await s.cache.get()).toEqual(V1);
  s.store(V2);
  s.advance(999);
  expect(await s.cache.get()).toEqual(V1);
  expect(s.reads()).toBe(1);
});

test("reads again once the TTL has passed, so a switched version is seen", async () => {
  const s = setup();
  await s.cache.get();
  s.store(V2);
  s.advance(1000);

  expect(await s.cache.get()).toEqual(V2);
  expect(s.reads()).toBe(2);
});

test("invalidate makes the next get read the repository", async () => {
  const s = setup();
  await s.cache.get();
  s.store(V2);

  s.cache.invalidate();

  expect(await s.cache.get()).toEqual(V2);
});

test("caches 'no active version yet' too", async () => {
  const s = setup();
  s.store(null);

  expect(await s.cache.get()).toBeNull();
  expect(await s.cache.get()).toBeNull();
  expect(s.reads()).toBe(1);
});

test("a failed read is not cached", async () => {
  let fail = true;
  const cache = new ActiveVersionCache(
    { getActiveVersion: async () => (fail ? Promise.reject(new Error("db")) : V1) },
    { ttlMs: 1000, clock: fakeClock(0) },
  );

  await expect(cache.get()).rejects.toThrow("db");
  fail = false;
  expect(await cache.get()).toEqual(V1);
});
