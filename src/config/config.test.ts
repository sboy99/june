import { test, expect } from "bun:test";
import { loadConfig } from "./config.ts";

test("applies defaults when optional env is absent", () => {
  const config = loadConfig({});
  expect(config).toEqual({
    port: 3000,
    logLevel: "info",
    dbPath: "data/june.db",
    traceFile: "data/traces.jsonl",
    workerTraceFile: "data/worker-traces.jsonl",
    jobLeaseMs: 30_000,
    lockLeaseMs: 30_000,
  });
});

test("reads trace files and lease durations from env", () => {
  const config = loadConfig({
    JUNE_TRACE_FILE: "t.jsonl",
    JUNE_WORKER_TRACE_FILE: "w.jsonl",
    JUNE_JOB_LEASE_MS: "5000",
    JUNE_LOCK_LEASE_MS: "7000",
  });
  expect(config).toMatchObject({
    traceFile: "t.jsonl",
    workerTraceFile: "w.jsonl",
    jobLeaseMs: 5000,
    lockLeaseMs: 7000,
  });
});

test("rejects a non-positive lease", () => {
  expect(() => loadConfig({ JUNE_JOB_LEASE_MS: "0" })).toThrow(/JUNE_JOB_LEASE_MS/);
});

test("throws an error naming the invalid variable", () => {
  expect(() => loadConfig({ PORT: "not-a-number" })).toThrow(/PORT/);
});

test("throws an error naming the variable for an unknown log level", () => {
  expect(() => loadConfig({ LOG_LEVEL: "loud" })).toThrow(/LOG_LEVEL/);
});
