import { z } from "zod";

const DEFAULT_PORT = 3000;
const DEFAULT_DB_PATH = "data/june.db";

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(DEFAULT_PORT),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
  JUNE_DB_PATH: z.string().min(1).default(DEFAULT_DB_PATH),
});

export interface Config {
  readonly port: number;
  readonly logLevel: "debug" | "info" | "warn" | "error";
  readonly dbPath: string;
}

export type Env = Readonly<Record<string, string | undefined>>;

/** Validates env and fails fast, naming every bad variable. Never echoes values. */
export function loadConfig(env: Env = process.env): Config {
  const result = envSchema.safeParse(env);
  if (!result.success) {
    const names = [...new Set(result.error.issues.map((i) => String(i.path[0])))];
    throw new Error(`Invalid configuration: ${names.join(", ")}`);
  }
  const { PORT, LOG_LEVEL, JUNE_DB_PATH } = result.data;
  return { port: PORT, logLevel: LOG_LEVEL, dbPath: JUNE_DB_PATH };
}
