import { join } from "node:path";
import { invalidConfig } from "./config-error.ts";
import { z } from "zod";
import type { Budgets, ModelPriceTable } from "@june/core";
import { DEFAULT_MODEL_PRICES } from "./loop-defaults.ts";

const DEFAULT_PORT = 3000;
const DEFAULT_HOME = ".june";
const DATA_DIR = "data";
const DEFAULT_LEASE_MS = 30_000;
const DEFAULT_USER_ID = "local";
const DEFAULT_HOST = "127.0.0.1";
const DEFAULT_HISTORY_TOKENS = 8000;
const DEFAULT_INPUT_MAX_CHARS = 20_000;
const DEFAULT_SOUL_FILE = "SOUL.md";
const DEFAULT_PROMPTS_DIR = "prompts";
const DEFAULT_SANDBOX_IMAGE = "june-sandbox:latest";
const DEFAULT_BROWSER_IMAGE = "june-sandbox-browser:latest";
const DEFAULT_SANDBOX_IDLE_MS = 600_000;
const DEFAULT_SANDBOX_CPUS = "1";
const DEFAULT_SANDBOX_MEMORY = "512m";
const DEFAULT_MAX_STEPS = 12;
const DEFAULT_MAX_TOKENS = 60_000;
const DEFAULT_MAX_COST_USD = 0.5;
const DEFAULT_MAX_WALL_MS = 120_000;
const DEFAULT_APPROVAL_TIMEOUT_MS = 300_000;
const DEFAULT_TOOL_OUTPUT_MAX_BYTES = 8192;

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(DEFAULT_PORT),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
  JUNE_HOME: z.string().min(1).default(DEFAULT_HOME),
  JUNE_DB_PATH: z.string().min(1).optional(),
  JUNE_TRACE_FILE: z.string().min(1).optional(),
  JUNE_WORKER_TRACE_FILE: z.string().min(1).optional(),
  JUNE_METRICS_FILE: z.string().min(1).optional(),
  JUNE_WORKER_METRICS_FILE: z.string().min(1).optional(),
  JUNE_JOB_LEASE_MS: z.coerce.number().int().positive().default(DEFAULT_LEASE_MS),
  JUNE_LOCK_LEASE_MS: z.coerce.number().int().positive().default(DEFAULT_LEASE_MS),
  JUNE_USER_ID: z.string().min(1).default(DEFAULT_USER_ID),
  HOST: z.string().min(1).default(DEFAULT_HOST),
  JUNE_HISTORY_TOKENS: z.coerce.number().int().positive().default(DEFAULT_HISTORY_TOKENS),
  JUNE_INPUT_MAX_CHARS: z.coerce.number().int().positive().default(DEFAULT_INPUT_MAX_CHARS),
  JUNE_SOUL_FILE: z.string().min(1).default(DEFAULT_SOUL_FILE),
  JUNE_PROMPTS_DIR: z.string().min(1).default(DEFAULT_PROMPTS_DIR),
  JUNE_SANDBOX_RUNTIME: z.string().min(1).optional(),
  JUNE_SANDBOX_IMAGE: z.string().min(1).default(DEFAULT_SANDBOX_IMAGE),
  JUNE_BROWSER_IMAGE: z.string().min(1).default(DEFAULT_BROWSER_IMAGE),
  JUNE_SANDBOX_IDLE_MS: z.coerce.number().int().positive().default(DEFAULT_SANDBOX_IDLE_MS),
  JUNE_WORKSPACE_ROOT: z.string().min(1).optional(),
  JUNE_SANDBOX_CPUS: z.string().regex(/^\d+(\.\d+)?$/).default(DEFAULT_SANDBOX_CPUS),
  JUNE_SANDBOX_MEMORY: z.string().regex(/^\d+[kmg]$/i).default(DEFAULT_SANDBOX_MEMORY),
  JUNE_LOOP_MAX_STEPS: z.coerce.number().int().positive().default(DEFAULT_MAX_STEPS),
  JUNE_LOOP_MAX_TOKENS: z.coerce.number().int().positive().default(DEFAULT_MAX_TOKENS),
  JUNE_LOOP_MAX_COST_USD: z.coerce.number().positive().default(DEFAULT_MAX_COST_USD),
  JUNE_LOOP_MAX_WALL_MS: z.coerce.number().int().positive().default(DEFAULT_MAX_WALL_MS),
  JUNE_APPROVAL_TIMEOUT_MS: z.coerce.number().int().positive().default(DEFAULT_APPROVAL_TIMEOUT_MS),
  JUNE_MCP_SERVERS_FILE: z.string().min(1).optional(),
  JUNE_FAKE_MODEL: z.preprocess((value) => (value === "" ? undefined : value), z.enum(["0", "1"]).default("0")),
  JUNE_TOOL_OUTPUT_MAX_BYTES: z.coerce.number().int().positive().default(DEFAULT_TOOL_OUTPUT_MAX_BYTES),
});

export interface Config {
  readonly port: number;
  readonly logLevel: "debug" | "info" | "warn" | "error";
  /** Root of june's runtime files; resolved once here. Runtime files default to `<home>/data/`. */
  readonly home: string;
  /** The git repo of Skill files, `<home>/skills`. Only the worker writes to it; the Sandbox never mounts it. */
  readonly skillsDir: string;
  readonly dbPath: string;
  readonly traceFile: string;
  readonly workerTraceFile: string;
  /** The api process appends its metrics here as JSONL. */
  readonly metricsFile: string;
  readonly workerMetricsFile: string;
  readonly cliSessionFile: string;
  readonly jobLeaseMs: number;
  readonly lockLeaseMs: number;
  readonly userId: string;
  readonly host: string;
  readonly historyTokens: number;
  readonly inputMaxChars: number;
  readonly soulFile: string;
  /** Folder of `<name>.md` prompt files the `PromptRegistry` reads. */
  readonly promptsDir: string;
  /** Docker `--runtime`, e.g. `runsc` for gVisor. Unset: Docker default. */
  readonly sandboxRuntime: string | undefined;
  readonly sandboxImage: string;
  readonly browserImage: string;
  readonly sandboxIdleMs: number;
  readonly workspaceRoot: string;
  readonly sandboxCpus: string;
  readonly sandboxMemory: string;
  /** JSON file listing MCP servers. Unset: no MCP tools. */
  readonly mcpServersFile: string | undefined;
  /** Cap for stored tool args and results; applied as a character count. */
  readonly toolOutputMaxBytes: number;
  /** `JUNE_FAKE_MODEL=1`: wire the scripted fake gateway and embedder so the app runs offline. */
  readonly fakeModel: boolean;
  /** Loop budgets for the user Principal. Env may set these; it can never set rules. */
  readonly budgets: Budgets;
  /** Model prices for the cost budget. Checked in, not set by env. */
  readonly prices: ModelPriceTable;
}

export type Env = Readonly<Record<string, string | undefined>>;

/** Validates env and fails fast, naming every bad variable. Never echoes values. */
export function loadConfig(env: Env = process.env): Config {
  const result = envSchema.safeParse(env);
  if (!result.success) {
    throw invalidConfig(result.error.issues);
  }
  const d = result.data;
  const dataPath = (name: string): string => join(d.JUNE_HOME, DATA_DIR, name);
  return {
    port: d.PORT,
    logLevel: d.LOG_LEVEL,
    home: d.JUNE_HOME,
    dbPath: d.JUNE_DB_PATH ?? dataPath("june.db"),
    traceFile: d.JUNE_TRACE_FILE ?? dataPath("traces.jsonl"),
    workerTraceFile: d.JUNE_WORKER_TRACE_FILE ?? dataPath("worker-traces.jsonl"),
    metricsFile: d.JUNE_METRICS_FILE ?? dataPath("metrics.jsonl"),
    workerMetricsFile: d.JUNE_WORKER_METRICS_FILE ?? dataPath("worker-metrics.jsonl"),
    cliSessionFile: dataPath("cli-session"),
    jobLeaseMs: d.JUNE_JOB_LEASE_MS,
    lockLeaseMs: d.JUNE_LOCK_LEASE_MS,
    userId: d.JUNE_USER_ID,
    host: d.HOST,
    historyTokens: d.JUNE_HISTORY_TOKENS,
    inputMaxChars: d.JUNE_INPUT_MAX_CHARS,
    soulFile: d.JUNE_SOUL_FILE,
    promptsDir: d.JUNE_PROMPTS_DIR,
    sandboxRuntime: d.JUNE_SANDBOX_RUNTIME,
    sandboxImage: d.JUNE_SANDBOX_IMAGE,
    browserImage: d.JUNE_BROWSER_IMAGE,
    sandboxIdleMs: d.JUNE_SANDBOX_IDLE_MS,
    workspaceRoot: d.JUNE_WORKSPACE_ROOT ?? dataPath("workspaces"),
    skillsDir: join(d.JUNE_HOME, "skills"),
    sandboxCpus: d.JUNE_SANDBOX_CPUS,
    sandboxMemory: d.JUNE_SANDBOX_MEMORY,
    mcpServersFile: d.JUNE_MCP_SERVERS_FILE,
    toolOutputMaxBytes: d.JUNE_TOOL_OUTPUT_MAX_BYTES,
    fakeModel: d.JUNE_FAKE_MODEL === "1",
    budgets: {
      maxSteps: d.JUNE_LOOP_MAX_STEPS,
      maxTokens: d.JUNE_LOOP_MAX_TOKENS,
      maxCostUsd: d.JUNE_LOOP_MAX_COST_USD,
      maxWallMs: d.JUNE_LOOP_MAX_WALL_MS,
      approvalTimeoutMs: d.JUNE_APPROVAL_TIMEOUT_MS,
    },
    prices: DEFAULT_MODEL_PRICES,
  };
}
