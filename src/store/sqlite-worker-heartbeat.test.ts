import { afterEach, expect, test } from "bun:test";

import { JuneDb } from "./june-db.ts";
import { SqliteWorkerHeartbeat } from "./sqlite-worker-heartbeat.ts";

const dbs: JuneDb[] = [];
afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
});

function setup(): SqliteWorkerHeartbeat {
  const db = JuneDb.open(":memory:");
  dbs.push(db);
  return new SqliteWorkerHeartbeat(db);
}

test("there is no beat before the worker has polled", async () => {
  expect(await setup().latest()).toBeNull();
});

test("each poll overwrites the worker's row, so the latest beat is the newest", async () => {
  const heartbeat = setup();

  await heartbeat.beat("w1", 1_000);
  await heartbeat.beat("w1", 2_000);

  expect(await heartbeat.latest()).toBe(2_000);
});

test("latest is the newest beat across workers", async () => {
  const heartbeat = setup();

  await heartbeat.beat("old-worker", 5_000);
  await heartbeat.beat("new-worker", 9_000);

  expect(await heartbeat.latest()).toBe(9_000);
});
