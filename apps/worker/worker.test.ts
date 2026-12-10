import { afterEach, expect, test } from "bun:test";

import { type FakeClock, fakeClock, fakeIds } from "@june/core";
import { InMemorySpanExporter } from "@june/obs";
import { JuneDb } from "@june/store";

import { createWorker } from "./create-worker.ts";

const dbs: JuneDb[] = [];
function setup(clock: FakeClock) {
  const db = JuneDb.open(":memory:");
  dbs.push(db);
  const exporter = new InMemorySpanExporter();
  const worker = createWorker({
    ids: fakeIds(),
    db,
    exporter,
    jobLeaseMs: 30_000,
    lockLeaseMs: 30_000,
    clock,
    onError: () => {},
    extraHandlers: {
      "always-fails": async () => {
        throw new Error("boom");
      },
    },
  });
  return { db, exporter, ...worker };
}
afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
});

test("runs a no-op job to completion with a span, an audit row and a bus event", async () => {
  const clock = fakeClock(1_000);
  const { queue, runner, bus, db, exporter } = setup(clock);
  const events: string[] = [];
  bus.subscribe("job.completed", (e) => void events.push(e.payload.jobId));
  const job = await queue.enqueue("noop");

  const ran = await runner.drain();

  expect(ran).toBe(1);
  expect((await queue.get(job.id))?.status).toBe("done");
  expect(events).toEqual([job.id]);
  expect(exporter.spans.map((s) => s.name)).toEqual(["job.noop"]);
  const audit = db.rows("audit_log");
  expect(audit).toHaveLength(1);
  expect(audit[0]).toMatchObject({
    user_id: "system",
    principal: "scheduler",
    action: "job.completed",
  });
});

test("a failing job retries with backoff up to the attempt limit, then fails", async () => {
  const clock = fakeClock(1_000);
  const { queue, runner } = setup(clock);
  const job = await queue.enqueue("always-fails", { maxAttempts: 3 });

  expect(await runner.drain()).toBe(1);
  expect(await queue.get(job.id)).toMatchObject({ status: "pending", attempts: 1 });
  expect(await runner.drain()).toBe(0);

  clock.advance(1_000);
  expect(await runner.drain()).toBe(1);
  clock.advance(2_000);
  expect(await runner.drain()).toBe(1);

  expect(await queue.get(job.id)).toMatchObject({ status: "failed", attempts: 3 });
  clock.advance(100_000);
  expect(await runner.drain()).toBe(0);
});

test("a job whose runner died is reclaimed after its lease expires", async () => {
  const clock = fakeClock(1_000);
  const { queue, runner } = setup(clock);
  const job = await queue.enqueue("noop");
  await queue.claim();

  expect(await runner.drain()).toBe(0);
  clock.advance(31_000);
  expect(await runner.drain()).toBe(1);
  expect(await queue.get(job.id)).toMatchObject({ status: "done", attempts: 2 });
});
