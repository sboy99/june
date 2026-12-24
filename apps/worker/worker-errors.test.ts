import { afterEach, expect, test } from "bun:test";

import { fakeClock, fakeIds } from "@june/core";
import { InMemorySpanExporter } from "@june/obs";
import { JuneDb } from "@june/store";

import { createWorker } from "./create-worker.ts";

const LEASE_MS = 30_000;
const dbs: JuneDb[] = [];

function setup(kind: string, thrown: unknown) {
  const db = JuneDb.open(":memory:");
  dbs.push(db);
  const exporter = new InMemorySpanExporter();
  const worker = createWorker({
    ids: fakeIds(),
    db,
    exporter,
    jobLeaseMs: LEASE_MS,
    lockLeaseMs: LEASE_MS,
    clock: fakeClock(1_000),
    onError: () => {},
    extraHandlers: {
      [kind]: async () => {
        throw thrown;
      },
    },
  });
  return { exporter, ...worker };
}

afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
});

test("a failing job stores a bounded error and keeps the message out of spans", async () => {
  const long = `sk-secret-${"x".repeat(2_000)}`;
  const { queue, runner, exporter } = setup("leaky", new RangeError(long));
  const job = await queue.enqueue("leaky", { maxAttempts: 1 });

  await runner.drain();

  const lastError = (await queue.get(job.id))?.lastError ?? "";
  expect(lastError.startsWith("RangeError: ")).toBe(true);
  expect(lastError.length).toBeLessThanOrEqual(200);
  const spans = JSON.stringify(exporter.spans);
  expect(spans).not.toContain(long);
  expect(spans).toContain('"message":"RangeError"');
  expect(spans).not.toContain("sk-secret");
});

test("a non-Error throw is never echoed into spans or last_error", async () => {
  const { queue, runner, exporter } = setup("weird", { apiKey: "sk-secret" });
  const job = await queue.enqueue("weird", { maxAttempts: 1 });

  await runner.drain();

  expect(JSON.stringify(exporter.spans)).not.toContain("sk-secret");
  expect((await queue.get(job.id))?.lastError).toBe("UnknownError");
});
