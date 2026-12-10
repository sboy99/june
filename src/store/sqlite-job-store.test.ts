import { afterEach, expect, test } from "bun:test";

import type { NewJob } from "@june/core";

import { JuneDb } from "./june-db.ts";
import { SqliteJobStore } from "./sqlite-job-store.ts";
import { SqliteLockStore } from "./sqlite-lock-store.ts";

const dbs: JuneDb[] = [];
function setup() {
  const db = JuneDb.open(":memory:");
  dbs.push(db);
  return { jobs: new SqliteJobStore(db), locks: new SqliteLockStore(db) };
}
afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
});

const job = (over: Partial<NewJob> = {}): NewJob => ({
  id: "j1",
  kind: "noop",
  payload: "{}",
  maxAttempts: 3,
  runAt: 0,
  now: 0,
  ...over,
});

test("a claimed job is not claimed twice", async () => {
  const { jobs } = setup();
  await jobs.insert(job());

  const first = await jobs.claimNext(10, 1010);
  const second = await jobs.claimNext(20, 1020);

  expect(first?.id).toBe("j1");
  expect(first?.attempts).toBe(1);
  expect(second).toBeNull();
});

test("an expired lease is reclaimable", async () => {
  const { jobs } = setup();
  await jobs.insert(job());
  await jobs.claimNext(10, 1010);

  expect(await jobs.claimNext(1009, 2009)).toBeNull();
  const reclaimed = await jobs.claimNext(1010, 2010);

  expect(reclaimed?.id).toBe("j1");
  expect(reclaimed?.attempts).toBe(2);
});

test("a job is not claimable before its run time", async () => {
  const { jobs } = setup();
  await jobs.insert(job({ runAt: 500 }));

  expect(await jobs.claimNext(499, 1499)).toBeNull();
  expect((await jobs.claimNext(500, 1500))?.id).toBe("j1");
});

test("an expired lease with no attempts left is not reclaimed", async () => {
  const { jobs } = setup();
  await jobs.insert(job({ maxAttempts: 1 }));
  await jobs.claimNext(10, 20);

  expect(await jobs.claimNext(100, 200)).toBeNull();
});

test("markDone and markFailed only affect a running job", async () => {
  const { jobs } = setup();
  await jobs.insert(job());

  await jobs.markDone("j1", 5);
  expect((await jobs.get("j1"))?.status).toBe("pending");

  await jobs.claimNext(10, 1010);
  await jobs.markFailed("j1", 20, "boom", 500);
  expect(await jobs.get("j1")).toMatchObject({
    status: "pending",
    runAt: 500,
    lastError: "boom",
    leaseUntil: null,
  });

  await jobs.claimNext(500, 1500);
  await jobs.markFailed("j1", 600, "boom2", null);
  expect((await jobs.get("j1"))?.status).toBe("failed");
});

test("locks are exclusive, renewable by the owner, reacquirable after expiry, released by owner only", async () => {
  const { locks } = setup();

  expect(await locks.tryAcquire("l", "a", 0, 100)).toBe(true);
  expect(await locks.tryAcquire("l", "b", 50, 150)).toBe(false);
  expect(await locks.tryAcquire("l", "a", 50, 200)).toBe(true);
  expect(await locks.tryAcquire("l", "b", 100, 300)).toBe(false);
  expect(await locks.tryAcquire("l", "b", 200, 300)).toBe(true);

  await locks.release("l", "a");
  expect(await locks.tryAcquire("l", "a", 250, 350)).toBe(false);
  await locks.release("l", "b");
  expect(await locks.tryAcquire("l", "a", 250, 350)).toBe(true);
});

test("releasing a running job's lease makes it claimable at once and refunds the interrupted attempt", async () => {
  const { jobs } = setup();
  await jobs.insert(job());
  await jobs.claimNext(10, 1_000_000);

  await jobs.releaseLeases(["j1"], 20);

  const released = await jobs.get("j1");
  expect(released?.status).toBe("pending");
  expect(released?.leaseUntil).toBeNull();
  expect(released?.attempts).toBe(0);
  expect((await jobs.claimNext(30, 1_000_030))?.id).toBe("j1");
});

test("releasing leases leaves finished jobs and unknown ids alone", async () => {
  const { jobs } = setup();
  await jobs.insert(job());
  await jobs.claimNext(10, 1010);
  await jobs.markDone("j1", 20);

  await jobs.releaseLeases(["j1", "missing"], 30);

  expect((await jobs.get("j1"))?.status).toBe("done");
});
