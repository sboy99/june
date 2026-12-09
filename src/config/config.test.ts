import { test, expect } from "bun:test";
import { loadConfig } from "./config.ts";
import { DEFAULT_MODEL_PRICES } from "./loop-defaults.ts";

test("applies defaults when optional env is absent", () => {
  const config = loadConfig({});
  expect(config).toEqual({
    port: 3000,
    logLevel: "info",
    home: ".june",
    dbPath: ".june/data/june.db",
    traceFile: ".june/data/traces.jsonl",
    workerTraceFile: ".june/data/worker-traces.jsonl",
    metricsFile: ".june/data/metrics.jsonl",
    workerMetricsFile: ".june/data/worker-metrics.jsonl",
    cliSessionFile: ".june/data/cli-session",
    jobLeaseMs: 30_000,
    lockLeaseMs: 30_000,
    userId: "local",
    host: "127.0.0.1",
    historyTokens: 8000,
    inputMaxChars: 20_000,
    soulFile: "SOUL.md",
    promptsDir: "prompts",
    sandboxRuntime: undefined,
    sandboxImage: "june-sandbox:latest",
    browserImage: "june-sandbox-browser:latest",
    sandboxIdleMs: 600_000,
    workspaceRoot: ".june/data/workspaces",
    skillsDir: ".june/skills",
    sandboxCpus: "1",
    sandboxMemory: "512m",
    mcpServersFile: undefined,
    toolOutputMaxBytes: 8192,
    fakeModel: false,
    budgets: {
      maxSteps: 12,
      maxTokens: 60_000,
      maxCostUsd: 0.5,
      maxWallMs: 120_000,
      approvalTimeoutMs: 300_000,
    },
    prices: DEFAULT_MODEL_PRICES,
  });
});

test("JUNE_HOME moves every runtime file default under its data directory", () => {
  const config = loadConfig({ JUNE_HOME: "/srv/june" });
  expect(config).toMatchObject({
    home: "/srv/june",
    dbPath: "/srv/june/data/june.db",
    traceFile: "/srv/june/data/traces.jsonl",
    workerTraceFile: "/srv/june/data/worker-traces.jsonl",
    cliSessionFile: "/srv/june/data/cli-session",
    workspaceRoot: "/srv/june/data/workspaces",
    skillsDir: "/srv/june/skills",
  });
});

test("an explicit path variable overrides the JUNE_HOME default", () => {
  const config = loadConfig({ JUNE_HOME: "/srv/june", JUNE_DB_PATH: "/elsewhere/j.db" });
  expect(config.dbPath).toBe("/elsewhere/j.db");
});

test("rejects an empty JUNE_HOME", () => {
  expect(() => loadConfig({ JUNE_HOME: "" })).toThrow(/JUNE_HOME/);
});

test("reads sandbox variables from env", () => {
  const config = loadConfig({
    JUNE_SANDBOX_RUNTIME: "runsc",
    JUNE_SANDBOX_IMAGE: "img:1",
    JUNE_SANDBOX_IDLE_MS: "5000",
    JUNE_WORKSPACE_ROOT: "/srv/ws",
    JUNE_SANDBOX_CPUS: "0.5",
    JUNE_SANDBOX_MEMORY: "1g",
  });
  expect(config).toMatchObject({
    sandboxRuntime: "runsc",
    sandboxImage: "img:1",
    sandboxIdleMs: 5000,
    workspaceRoot: "/srv/ws",
    sandboxCpus: "0.5",
    sandboxMemory: "1g",
    mcpServersFile: undefined,
    toolOutputMaxBytes: 8192,
    fakeModel: false,
  });
});

test.each([
  ["JUNE_SANDBOX_IDLE_MS", "0"],
  ["JUNE_SANDBOX_CPUS", "lots"],
  ["JUNE_SANDBOX_MEMORY", "big"],
])("rejects an invalid %s", (name, value) => {
  expect(() => loadConfig({ [name]: value })).toThrow(new RegExp(name));
});

test("reads Stage 1 variables from env", () => {
  const config = loadConfig({
    JUNE_USER_ID: "sagar",
    HOST: "0.0.0.0",
    JUNE_HISTORY_TOKENS: "100",
    JUNE_INPUT_MAX_CHARS: "50",
    JUNE_SOUL_FILE: "p.md",
  });
  expect(config).toMatchObject({
    userId: "sagar",
    host: "0.0.0.0",
    historyTokens: 100,
    inputMaxChars: 50,
    soulFile: "p.md",
  });
});

test.each(["JUNE_HISTORY_TOKENS", "JUNE_INPUT_MAX_CHARS"])("rejects a non-positive %s", (name) => {
  expect(() => loadConfig({ [name]: "0" })).toThrow(new RegExp(name));
});

test("rejects an empty user id", () => {
  expect(() => loadConfig({ JUNE_USER_ID: "" })).toThrow(/JUNE_USER_ID/);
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
