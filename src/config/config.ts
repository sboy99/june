import { z } from "zod";

const DEFAULT_PORT = 3000;
const DEFAULT_DB_PATH = "data/june.db";
const DEFAULT_API_TRACE_FILE = "data/traces.jsonl";
const DEFAULT_WORKER_TRACE_FILE = "data/worker-traces.jsonl";
const DEFAULT_LEASE_MS = 30_000;

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(DEFAULT_PORT),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
  JUNE_DB_PATH: z.string().min(1).default(DEFAULT_DB_PATH),
  JUNE_TRACE_FILE: z.string().min(1).default(DEFAULT_API_TRACE_FILE),
  JUNE_WORKER_TRACE_FILE: z.string().min(1).default(DEFAULT_WORKER_TRACE_FILE),
  JUNE_JOB_LEASE_MS: z.coerce.number().int().positive().default(DEFAULT_LEASE_MS),
  JUNE_LOCK_LEASE_MS: z.coerce.number().int().positive().default(DEFAULT_LEASE_MS),
});

export interface Config {
  readonly port: number;
  readonly logLevel: "debug" | "info" | "warn" | "error";
  readonly dbPath: string;
  readonly traceFile: string;
  readonly workerTraceFile: string;
  readonly jobLeaseMs: number;
  readonly lockLeaseMs: number;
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
  };
}
