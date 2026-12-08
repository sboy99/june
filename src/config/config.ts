import { z } from "zod";
import type { Budgets } from "@june/core";

const DEFAULT_PORT = 3000;
const DEFAULT_DB_PATH = "data/june.db";
const DEFAULT_API_TRACE_FILE = "data/traces.jsonl";
const DEFAULT_WORKER_TRACE_FILE = "data/worker-traces.jsonl";
const DEFAULT_LEASE_MS = 30_000;
const DEFAULT_USER_ID = "local";
const DEFAULT_HOST = "127.0.0.1";
const DEFAULT_HISTORY_TOKENS = 8000;
const DEFAULT_INPUT_MAX_CHARS = 20_000;
const DEFAULT_PERSONA_FILE = "persona.md";
const DEFAULT_MAX_STEPS = 12;
const DEFAULT_MAX_TOKENS = 60_000;
const DEFAULT_MAX_COST_USD = 0.5;
const DEFAULT_MAX_WALL_MS = 120_000;
const DEFAULT_APPROVAL_TIMEOUT_MS = 300_000;

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(DEFAULT_PORT),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
  JUNE_DB_PATH: z.string().min(1).default(DEFAULT_DB_PATH),
  JUNE_TRACE_FILE: z.string().min(1).default(DEFAULT_API_TRACE_FILE),
  JUNE_WORKER_TRACE_FILE: z.string().min(1).default(DEFAULT_WORKER_TRACE_FILE),
  JUNE_JOB_LEASE_MS: z.coerce.number().int().positive().default(DEFAULT_LEASE_MS),
  JUNE_LOCK_LEASE_MS: z.coerce.number().int().positive().default(DEFAULT_LEASE_MS),
  JUNE_USER_ID: z.string().min(1).default(DEFAULT_USER_ID),
  HOST: z.string().min(1).default(DEFAULT_HOST),
  JUNE_HISTORY_TOKENS: z.coerce.number().int().positive().default(DEFAULT_HISTORY_TOKENS),
  JUNE_INPUT_MAX_CHARS: z.coerce.number().int().positive().default(DEFAULT_INPUT_MAX_CHARS),
  JUNE_PERSONA_FILE: z.string().min(1).default(DEFAULT_PERSONA_FILE),
  JUNE_LOOP_MAX_STEPS: z.coerce.number().int().positive().default(DEFAULT_MAX_STEPS),
  JUNE_LOOP_MAX_TOKENS: z.coerce.number().int().positive().default(DEFAULT_MAX_TOKENS),
  JUNE_LOOP_MAX_COST_USD: z.coerce.number().positive().default(DEFAULT_MAX_COST_USD),
  JUNE_LOOP_MAX_WALL_MS: z.coerce.number().int().positive().default(DEFAULT_MAX_WALL_MS),
  JUNE_APPROVAL_TIMEOUT_MS: z.coerce.number().int().positive().default(DEFAULT_APPROVAL_TIMEOUT_MS),
});

export interface Config {
  readonly port: number;
  readonly logLevel: "debug" | "info" | "warn" | "error";
  readonly dbPath: string;
  readonly traceFile: string;
  readonly workerTraceFile: string;
  readonly jobLeaseMs: number;
  readonly lockLeaseMs: number;
  readonly userId: string;
  readonly host: string;
  readonly historyTokens: number;
  readonly inputMaxChars: number;
  readonly personaFile: string;
  /** Loop budgets for the user Principal. Env may set these; it can never set rules. */
  readonly budgets: Budgets;
}

export type Env = Readonly<Record<string, string | undefined>>;

/** Validates env and fails fast, naming every bad variable. Never echoes values. */
export function loadConfig(env: Env = process.env): Config {
  const result = envSchema.safeParse(env);
  if (!result.success) {
    const names = [...new Set(result.error.issues.map((i) => String(i.path[0])))];
    throw new Error(`Invalid configuration: ${names.join(", ")}`);
  }
  const d = result.data;
  return {
    port: d.PORT,
    logLevel: d.LOG_LEVEL,
    dbPath: d.JUNE_DB_PATH,
    traceFile: d.JUNE_TRACE_FILE,
    workerTraceFile: d.JUNE_WORKER_TRACE_FILE,
    jobLeaseMs: d.JUNE_JOB_LEASE_MS,
    lockLeaseMs: d.JUNE_LOCK_LEASE_MS,
    userId: d.JUNE_USER_ID,
    host: d.HOST,
    historyTokens: d.JUNE_HISTORY_TOKENS,
    inputMaxChars: d.JUNE_INPUT_MAX_CHARS,
    personaFile: d.JUNE_PERSONA_FILE,
    budgets: {
      maxSteps: d.JUNE_LOOP_MAX_STEPS,
      maxTokens: d.JUNE_LOOP_MAX_TOKENS,
      maxCostUsd: d.JUNE_LOOP_MAX_COST_USD,
      maxWallMs: d.JUNE_LOOP_MAX_WALL_MS,
      approvalTimeoutMs: d.JUNE_APPROVAL_TIMEOUT_MS,
    },
  };
}
