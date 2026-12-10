import { afterEach, expect, test } from "bun:test";

import { JuneDb } from "./june-db.ts";
import { SqliteApiTokenRepository, SqliteIdempotencyStore } from "./sqlite-inbound-repositories.ts";

const TTL = 1_000;
const dbs: JuneDb[] = [];
afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
});
const open = (): JuneDb => {
  const db = JuneDb.open(":memory:");
  dbs.push(db);
  return db;
};

test("the first claim of a key wins, a second sees it running, and complete turns it into a replay", async () => {
  const store = new SqliteIdempotencyStore(open());

  const first = await store.claim("u1", "k", "s1", 0, TTL);
  const second = await store.claim("u1", "k", "s1", 10, TTL);
  await store.complete("u1", "k", "turn-1");
  const third = await store.claim("u1", "k", "s1", 20, TTL);

  expect(first).toEqual({ status: "claimed" });
  expect(second).toEqual({ status: "running" });
  expect(third).toEqual({ status: "completed", sessionId: "s1", turnId: "turn-1" });
});

test("keys are scoped per user", async () => {
  const store = new SqliteIdempotencyStore(open());
  await store.claim("u1", "k", "s1", 0, TTL);

  expect(await store.claim("u2", "k", "s2", 0, TTL)).toEqual({ status: "claimed" });
});

test("an entry older than the TTL counts as absent and is claimed afresh", async () => {
  const store = new SqliteIdempotencyStore(open());
  await store.claim("u1", "k", "s1", 0, TTL);
  await store.complete("u1", "k", "turn-1");

  const later = await store.claim("u1", "k", "s2", TTL, TTL);

  expect(later).toEqual({ status: "claimed" });
});

test("release frees a key so it can be claimed again", async () => {
  const store = new SqliteIdempotencyStore(open());
  await store.claim("u1", "k", "s1", 0, TTL);

  await store.release("u1", "k");

  expect(await store.claim("u1", "k", "s1", 1, TTL)).toEqual({ status: "claimed" });
});

test("prune deletes only entries created before the cutoff", async () => {
  const store = new SqliteIdempotencyStore(open());
  await store.claim("u1", "old", "s", 0, TTL);
  await store.claim("u1", "new", "s", 500, TTL);

  const pruned = await store.prune(100);

  expect(pruned).toBe(1);
  expect((await store.claim("u1", "new", "s", 600, TTL)).status).toBe("running");
  expect((await store.claim("u1", "old", "s", 600, TTL)).status).toBe("claimed");
});

test("a token is found by its hash until revoked, and countActive follows", async () => {
  const tokens = new SqliteApiTokenRepository(open());
  await tokens.insert({
    id: "t1",
    userId: "u1",
    tokenHash: "h1",
    createdAt: "2026-01-01T00:00:00.000Z",
  });

  expect(await tokens.findActiveByHash("h1")).toEqual({ id: "t1", userId: "u1" });
  expect(await tokens.countActive()).toBe(1);
  expect(await tokens.revoke("t1", "2026-01-02T00:00:00.000Z")).toBe(true);
  expect(await tokens.findActiveByHash("h1")).toBeNull();
  expect(await tokens.countActive()).toBe(0);
  expect(await tokens.revoke("t1", "2026-01-03T00:00:00.000Z")).toBe(false);
  expect(await tokens.revoke("missing", "2026-01-03T00:00:00.000Z")).toBe(false);
});
