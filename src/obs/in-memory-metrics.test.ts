import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { fakeClock } from "@june/core";

import { InMemoryMetrics } from "./in-memory-metrics.ts";
import { MetricsFlusher } from "./metrics-flusher.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

test("counters add up per name and label set, whatever the label order", () => {
  const metrics = new InMemoryMetrics();

  metrics.counter("gate.verdict", { gate: "1", verdict: "allow" });
  metrics.counter("gate.verdict", { verdict: "allow", gate: "1" });
  metrics.counter("gate.verdict", { gate: "1", verdict: "deny" });
  metrics.counter("model.tokens", { direction: "input" }, 40);

  expect(metrics.counterValue("gate.verdict", { gate: "1", verdict: "allow" })).toBe(2);
  expect(metrics.counterValue("gate.verdict", { gate: "1", verdict: "deny" })).toBe(1);
  expect(metrics.counterValue("model.tokens", { direction: "input" })).toBe(40);
  expect(metrics.counterValue("never.seen")).toBe(0);
});

test("histograms keep count, sum, min and max", () => {
  const metrics = new InMemoryMetrics();

  for (const value of [30, 10, 20]) metrics.histogram("turn.latency_ms", value);

  expect(metrics.snapshot()).toEqual([
    { name: "turn.latency_ms", type: "histogram", labels: {}, count: 3, sum: 60, min: 10, max: 30 },
  ]);
});

test("flushing appends one JSON line per measurement with the time, and keeps cumulative values", () => {
  const dir = mkdtempSync(join(tmpdir(), "june-metrics-"));
  dirs.push(dir);
  const path = join(dir, "metrics.jsonl");
  const clock = fakeClock("2026-01-01T00:00:00.000Z");
  const metrics = new InMemoryMetrics();
  const flusher = new MetricsFlusher(metrics, path, clock);
  metrics.counter("jobs.done", { kind: "noop" });
  metrics.histogram("job.lag_ms", 5, { kind: "noop" });

  flusher.flush();
  metrics.counter("jobs.done", { kind: "noop" });
  clock.advance(1000);
  flusher.flush();

  const lines = readFileSync(path, "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  expect(lines).toEqual([
    {
      at: "2026-01-01T00:00:00.000Z",
      name: "jobs.done",
      type: "counter",
      labels: { kind: "noop" },
      value: 1,
    },
    {
      at: "2026-01-01T00:00:00.000Z",
      name: "job.lag_ms",
      type: "histogram",
      labels: { kind: "noop" },
      count: 1,
      sum: 5,
      min: 5,
      max: 5,
    },
    {
      at: "2026-01-01T00:00:01.000Z",
      name: "jobs.done",
      type: "counter",
      labels: { kind: "noop" },
      value: 2,
    },
    {
      at: "2026-01-01T00:00:01.000Z",
      name: "job.lag_ms",
      type: "histogram",
      labels: { kind: "noop" },
      count: 1,
      sum: 5,
      min: 5,
      max: 5,
    },
  ]);
});
