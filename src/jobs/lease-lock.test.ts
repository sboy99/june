import { beforeEach, expect, test } from "bun:test";

import { fakeClock, type ILockStore } from "@june/core";

import { LeaseLock } from "./lease-lock.ts";

const LEASE_MS = 30_000;

/** Owner per lock name; leases never expire in these tests. */
class MapLockStore implements ILockStore {
  readonly owners = new Map<string, string>();

  public async tryAcquire(name: string, owner: string): Promise<boolean> {
    const current = this.owners.get(name);
    if (current !== undefined && current !== owner) return false;
    this.owners.set(name, owner);
    return true;
  }

  public async release(name: string, owner: string): Promise<void> {
    if (this.owners.get(name) === owner) this.owners.delete(name);
  }
}

let store: MapLockStore;
const clock = fakeClock();

const lockFor = (owner: string): LeaseLock =>
  new LeaseLock(store, owner, { clock, leaseMs: LEASE_MS });
const heldNames = (): readonly string[] => [...store.owners.keys()];

beforeEach(() => {
  store = new MapLockStore();
});

test("releaseAll frees every lock this owner acquired", async () => {
  const lock = lockFor("worker-a");
  await lock.tryAcquire("job-runner");
  await lock.tryAcquire("scheduler.tick");

  await lock.releaseAll();

  expect(heldNames()).toEqual([]);
});

test("releaseAll leaves a lock held by another owner", async () => {
  const mine = lockFor("worker-a");
  const theirs = lockFor("worker-b");
  await mine.tryAcquire("job-runner");
  await theirs.tryAcquire("scheduler.tick");

  await mine.releaseAll();

  expect(heldNames()).toEqual(["scheduler.tick"]);
});

test("a lock refused to this owner is not released later by releaseAll", async () => {
  const theirs = lockFor("worker-b");
  const mine = lockFor("worker-a");
  await theirs.tryAcquire("job-runner");
  expect(await mine.tryAcquire("job-runner")).toBe(false);

  await mine.releaseAll();

  expect(heldNames()).toEqual(["job-runner"]);
});

test("releaseAll is safe to call twice", async () => {
  const lock = lockFor("worker-a");
  await lock.tryAcquire("job-runner");

  await lock.releaseAll();
  await lock.releaseAll();

  expect(heldNames()).toEqual([]);
});
