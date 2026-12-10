import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createWorker } from "@app/worker/create-worker.ts";
import { fakeClock, fakeIds } from "@june/core";
import {
  FakeModelGateway,
  ModelGateway,
  ModelProviderError,
  type ModelStreamProvider,
} from "@june/gateway";
import { InMemoryMetrics, InMemorySpanExporter, MetricsFlusher, Tracer } from "@june/obs";
import { JuneDb, SqliteAuditLog } from "@june/store";

import { createEvalApp } from "../support/eval-app.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const USAGE = { inputTokens: 1000, outputTokens: 500 };
const JOB_WAIT_MS = 250;

interface MetricLine {
  readonly name: string;
  readonly type: string;
  readonly labels: Record<string, string>;
  readonly value?: number;
  readonly count?: number;
}

/** Hard Eval (spec exit criterion 8): after a fake-model run the metrics file holds every listed measurement. */
test("the metrics file lists turn latency, tokens, cost, Gate verdicts, job lag and breaker state after a run", async () => {
  // Arrange: a primary that is down and a fallback that answers, so the breaker trips and tokens are spent.
  const dir = mkdtempSync(join(tmpdir(), "june-metrics-eval-"));
  dirs.push(dir);
  const metricsPath = join(dir, "metrics.jsonl");
  const backup = new FakeModelGateway([
    { type: "delta", text: "Hello." },
    { type: "usage", usage: USAGE, model: "backup" },
  ]);
  const provider: ModelStreamProvider = {
    async *stream(request, model) {
      if (model === "primary") throw new ModelProviderError("Model provider is unavailable", 503);
      yield* backup.stream(request, "main");
    },
  };
  const db = JuneDb.open(":memory:");
  try {
    const metrics = new InMemoryMetrics();
    const clock = fakeClock("2026-01-01T00:00:00.000Z");
    const gateway = new ModelGateway(
      provider,
      { main: "primary", small: "primary" },
      new Tracer(new InMemorySpanExporter(), clock),
      clock,
      {
        fallbackModel: "backup",
        audit: new SqliteAuditLog(db),
        metrics,
        breaker: { failureThreshold: 1, cooldownMs: 30_000 },
      },
    );
    const { app } = await createEvalApp({
      db,
      userId: "u1",
      gateway,
      metrics,
      prices: { backup: { inputPerMillion: 2, outputPerMillion: 4 } },
    });

    // Act: one Turn through the API, and one job through the worker's runner that waited before it was claimed.
    const created = await app.request("/sessions", { method: "POST" });
    const { sessionId } = (await created.json()) as { sessionId: string };
    const turn = await app.request(`/sessions/${sessionId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "hi" }),
    });
    await turn.text();
    const worker = createWorker({
      db,
      exporter: new InMemorySpanExporter(),
      jobLeaseMs: 30_000,
      lockLeaseMs: 30_000,
      clock,
      ids: fakeIds(),
      metrics,
    });
    await worker.queue.enqueue("noop");
    clock.advance(JOB_WAIT_MS);
    await worker.runner.drain();
    new MetricsFlusher(metrics, metricsPath, clock).flush();

    // Assert
    const lines = readFileSync(metricsPath, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as MetricLine);
    const find = (name: string, labels: Record<string, string>): MetricLine | undefined =>
      lines.find(
        (l) => l.name === name && Object.entries(labels).every(([k, v]) => l.labels[k] === v),
      );
    expect(find("turn.latency_ms", { outcome: "completed" })).toMatchObject({
      type: "histogram",
      count: 1,
    });
    expect(find("model.tokens", { model: "backup", direction: "input" })?.value).toBe(
      USAGE.inputTokens,
    );
    expect(find("model.tokens", { model: "backup", direction: "output" })?.value).toBe(
      USAGE.outputTokens,
    );
    // 1000 input tokens at $2 per million plus 500 output tokens at $4 per million.
    expect(find("model.cost_usd", { model: "backup" })?.value).toBeCloseTo(0.004, 9);
    expect(find("gate.verdict", { gate: "1", verdict: "allow" })?.value).toBe(1);
    expect(find("job.lag_ms", { kind: "noop" })).toMatchObject({
      type: "histogram",
      count: 1,
      sum: JOB_WAIT_MS,
    });
    expect(find("model.breaker.transition", { model: "primary", to: "open" })?.value).toBe(1);
    expect(find("model.breaker.state", { model: "primary" })).toMatchObject({
      type: "histogram",
      max: 2,
    });
  } finally {
    db.close();
  }
});
