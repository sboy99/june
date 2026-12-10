import { afterEach, beforeEach, expect, test } from "bun:test";

import { createLifecycle } from "@app/worker/lifecycle.ts";
import { fakeClock, fakeIds } from "@june/core";
import { FakeModelGateway } from "@june/gateway";
import { LeaseLock } from "@june/jobs";
import { LifecycleBusy, lifecycleLockName } from "@june/memory";
import { reflectionLockName } from "@june/reflection";
import { JuneDb, SqliteLockStore } from "@june/store";

import { createEvalApp, type EvalApp } from "../support/eval-app.ts";
import { seedSemantic } from "../support/learning.ts";
import { MEMORY_TEXT_TABLES, tableText } from "../support/memory-scan.ts";
import {} from "../support/runs.ts";

const USER_ID = "keeper";
const OTHER_ID = "bystander";
const NOW = Date.parse("2026-06-01T00:00:00.000Z");
const LEASE_MS = 30_000;
const EXPIRED_TEXT = "The user is on a trial plan until May";
const DUPLICATE_TEXT = "The user prefers dark mode in every editor";

let db: JuneDb;
beforeEach(() => {
  db = JuneDb.open(":memory:");
});
afterEach(() => db.close());

const lockFor = (owner: string, clock = fakeClock(NOW)) =>
  new LeaseLock(new SqliteLockStore(db), owner, { leaseMs: LEASE_MS, clock: clock });

async function seeded(): Promise<{
  evalApp: EvalApp;
  lifecycle: ReturnType<typeof createLifecycle>;
}> {
  const evalApp = await createEvalApp({ db, userId: USER_ID, gateway: FakeModelGateway.steps([]) });
  await seedSemantic(evalApp, USER_ID, "stale", EXPIRED_TEXT, {
    expiresAt: "2026-05-15T00:00:00.000Z",
  });
  await seedSemantic(evalApp, USER_ID, "older", DUPLICATE_TEXT, {
    createdAt: "2026-04-01T00:00:00.000Z",
  });
  await seedSemantic(evalApp, USER_ID, "newer", DUPLICATE_TEXT, {
    createdAt: "2026-05-01T00:00:00.000Z",
  });
  await seedSemantic(evalApp, USER_ID, "unrelated", "The user keeps a pet axolotl", {
    createdAt: "2026-05-02T00:00:00.000Z",
  });
  await seedSemantic(evalApp, OTHER_ID, "theirs-stale", EXPIRED_TEXT, {
    expiresAt: "2026-05-15T00:00:00.000Z",
  });
  return {
    evalApp,
    lifecycle: createLifecycle({ db, lock: lockFor("w1"), clock: fakeClock(NOW), ids: fakeIds() }),
  };
}

const idsOf = (rows: readonly Record<string, unknown>[]): string[] =>
  rows.map((r) => String(r.id)).sort();

test("exit 3: the dry-run report equals the applied changes, and a dry run changes nothing", async () => {
  const { lifecycle } = await seeded();
  const memoriesBefore = db.rows("memories");
  const opsBefore = db.rows("memory_ops");

  const dry = await lifecycle.sweeper.sweep(USER_ID, { dryRun: true });

  expect(dry.applied).toBe(false);
  expect(db.rows("memories")).toEqual(memoriesBefore);
  expect(db.rows("memory_ops")).toEqual(opsBefore);

  const applied = await lifecycle.sweeper.sweep(USER_ID, { dryRun: false });

  expect(applied.report).toEqual(dry.report);
  expect(applied.applied).toBe(true);
  // The report is not just equal to itself: it matches what the tables now show.
  const after = db.rows("memories").filter((r) => r.user_id === USER_ID);
  const removed = idsOf(memoriesBefore.filter((r) => r.user_id === USER_ID)).filter(
    (id) => !idsOf(after).includes(id),
  );
  const linked = after
    .filter((r) => r.superseded_by !== null)
    .map((r) => [String(r.id), String(r.superseded_by)]);
  expect(removed).toEqual(applied.report.expired.map((e) => e.memoryId));
  expect(removed).toEqual(["stale"]);
  expect(linked).toEqual(applied.report.superseded.map((s) => [s.memoryId, s.keptId]));
  expect(linked).toEqual([["older", "newer"]]);
});

test("the sweep deletes only expired rows, keeps stored Importance, and never writes content to the op log", async () => {
  const { lifecycle } = await seeded();

  await lifecycle.sweeper.sweep(USER_ID, { dryRun: false });

  const survivors = db.rows("memories").filter((r) => r.user_id === USER_ID);
  expect(idsOf(survivors)).toEqual(["newer", "older", "unrelated"]);
  expect(survivors.every((r) => r.importance === 0.6)).toBe(true);
  const forgot = db.rows("memory_ops").filter((o) => o.op === "forget");
  expect(forgot).toHaveLength(1);
  expect(forgot[0]).toMatchObject({ memory_id: "stale", source: "lifecycle", user_id: USER_ID });
  const ops = tableText(db, ["memory_ops"]).memory_ops!;
  expect(ops).not.toContain("trial plan");
  expect(tableText(db, MEMORY_TEXT_TABLES).memories).not.toContain(`"id":"stale"`);
});

test("Rule 1: sweeping one user never touches another user's Memories", async () => {
  const { lifecycle } = await seeded();

  await lifecycle.sweeper.sweep(USER_ID, { dryRun: false });

  expect(db.rows("memories").some((r) => r.id === "theirs-stale" && r.user_id === OTHER_ID)).toBe(
    true,
  );
});

test("exit 6: a sweep never runs while the user's Reflection holds its lock, nor two sweeps at once", async () => {
  const { lifecycle } = await seeded();
  const before = db.rows("memories");

  expect(await lockFor("reflector").tryAcquire(reflectionLockName(USER_ID))).toBe(true);
  await expect(lifecycle.sweeper.sweep(USER_ID, { dryRun: false })).rejects.toBeInstanceOf(
    LifecycleBusy,
  );
  expect(await lifecycle.sweepAll({ dryRun: false })).toEqual([]);
  await lockFor("reflector").release(reflectionLockName(USER_ID));

  expect(await lockFor("other-sweeper").tryAcquire(lifecycleLockName(USER_ID))).toBe(true);
  await expect(lifecycle.sweeper.sweep(USER_ID, { dryRun: true })).rejects.toBeInstanceOf(
    LifecycleBusy,
  );
  expect(db.rows("memories")).toEqual(before);
});

test("exit 6: a finished sweep frees its locks, so the next Reflection or sweep can start", async () => {
  const { lifecycle } = await seeded();
  const reflector = lockFor("reflector");

  await lifecycle.sweeper.sweep(USER_ID, { dryRun: false });

  expect(await reflector.tryAcquire(reflectionLockName(USER_ID))).toBe(true);
  expect(await lockFor("w2").tryAcquire(lifecycleLockName(USER_ID))).toBe(true);
});
