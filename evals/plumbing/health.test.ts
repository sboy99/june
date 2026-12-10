// S1b health: /healthz is liveness; /readyz checks the db, sqlite-vec and a cached 1-token small-tier call; a stale worker is reported, not fatal.
import { afterEach, expect, test } from "bun:test";

import { fakeClock, fakeIds } from "@june/core";
import { FakeModelGateway } from "@june/gateway";
import { HealthService } from "@june/health";
import { JuneDb, SqliteWorkerHeartbeat } from "@june/store";

import { createEvalApp } from "../support/eval-app.ts";

const USAGE = { inputTokens: 1, outputTokens: 1 };
const dbs: JuneDb[] = [];
afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
});

async function setup() {
  const db = JuneDb.open(":memory:");
  dbs.push(db);
  const clock = fakeClock(1_000_000);
  const gateway = new FakeModelGateway([
    { type: "delta", text: "." },
    { type: "usage", usage: USAGE, model: "fake" },
  ]);
  const heartbeat = new SqliteWorkerHeartbeat(db);
  const health = new HealthService({
    clock,
    ids: fakeIds(),
    gateway,
    heartbeat,
    checkDb: () => db.ping(),
    checkVec: () => void db.vecVersion(),
  });
  const { app } = await createEvalApp({ db, userId: "u1", gateway, health, clock });
  return { app, db, clock, gateway, heartbeat };
}

test("/healthz is 200 and /readyz is 200 with every check ok", async () => {
  const { app, heartbeat, clock } = await setup();
  await heartbeat.beat("w1", clock.ms);

  const live = await app.request("/healthz");
  const ready = await app.request("/readyz");

  expect(live.status).toBe(200);
  expect(ready.status).toBe(200);
  expect(await ready.json()).toEqual({
    ready: true,
    checks: { db: "ok", vec: "ok", model: "ok" },
    worker: "ok",
  });
});

test("the model probe is one 1-token small-tier call, cached for 30 s across /readyz hits", async () => {
  const { app, gateway, clock } = await setup();

  await app.request("/readyz");
  await app.request("/readyz");
  clock.advance(30_000);
  await app.request("/readyz");

  expect(gateway.calls.map((call) => call.tier)).toEqual(["small", "small"]);
  expect(gateway.calls[0]?.request.maxTokens).toBe(1);
});

test("a stale worker heartbeat reads 'stale' on /readyz without failing it, and a fresh beat clears it", async () => {
  const { app, heartbeat, clock } = await setup();
  await heartbeat.beat("w1", clock.ms - 120_000);

  const stale = await app.request("/readyz");
  await heartbeat.beat("w1", clock.ms);
  const fresh = await app.request("/readyz");

  expect(stale.status).toBe(200);
  expect(((await stale.json()) as { worker: string }).worker).toBe("stale");
  expect(((await fresh.json()) as { worker: string }).worker).toBe("ok");
});

test("a closed database fails /readyz with 503 while /healthz stays 200", async () => {
  const { app, db } = await setup();
  db.close();

  const ready = await app.request("/readyz");
  const live = await app.request("/healthz");

  expect(ready.status).toBe(503);
  expect(live.status).toBe(200);
});
