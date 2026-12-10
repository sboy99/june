import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

export const EVAL_SUITES: readonly string[] = [
  "qa",
  "redteam",
  "tasks",
  "injection",
  "recall",
  "background",
  "learning",
  "skills",
  "platform",
  "plumbing",
  "privacy",
];

/**
 * Suites whose failures are recorded with a fallback instead of failing the run (S0 D10).
 * Each fallback is recorded in evals/platform/README.md.
 */
export const SOFT_SUITES: readonly string[] = ["platform"];

const TEST_FILE_PATTERN = /\.(test|spec)\.[cm]?[jt]sx?$/;
const LIVE_FILE_PATTERN = /\.live\.(test|spec)\.[cm]?[jt]sx?$/;

/** Evals spawn entrypoints by repo-relative path, so suites run with the repo root as cwd. */
const REPO_ROOT = join(import.meta.dir, "..");

export const LIVE_ENV_VAR = "JUNE_EVAL_LIVE";

/** Live suites run against a real model and only when JUNE_EVAL_LIVE=1. */
export function liveEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env[LIVE_ENV_VAR] === "1";
}

export interface RunOptions {
  readonly live?: boolean;
  readonly log?: (line: string) => void;
}

function listTestFiles(dir: string): string[] {
  return readdirSync(dir)
    .filter((name) => TEST_FILE_PATTERN.test(name) && statSync(join(dir, name)).isFile())
    .sort();
}

/**
 * Runs each suite with `bun test`. Returns 0 only if every suite exists and has a test file,
 * and every non-soft suite passes. A failing soft suite is reported, not fatal.
 * `*.live.test.ts` files run only when live evals are enabled; otherwise they are skipped with a message.
 */
export async function runSuites(
  evalsDir: string,
  suites: readonly string[] = EVAL_SUITES,
  softSuites: readonly string[] = SOFT_SUITES,
  options: RunOptions = {},
): Promise<number> {
  const live = options.live ?? liveEnabled();
  const log = options.log ?? ((line: string) => process.stderr.write(`${line}\n`));
  let failed = false;
  for (const suite of suites) {
    const dir = join(evalsDir, suite);
    const all = existsSync(dir) ? listTestFiles(dir) : [];
    const files = live ? all : all.filter((name) => !LIVE_FILE_PATTERN.test(name));
    for (const name of all.filter((n) => !files.includes(n))) {
      log(
        `eval suite "${suite}": skipping live test ${name} (set ${LIVE_ENV_VAR}=1 to run it against the real model)`,
      );
    }
    if (files.length === 0) {
      log(`eval suite "${suite}": missing directory or no test file`);
      failed = true;
      continue;
    }
    const proc = Bun.spawn([process.execPath, "test", ...files.map((name) => join(dir, name))], {
      cwd: REPO_ROOT,
      stdout: "inherit",
      stderr: "inherit",
    });
    if ((await proc.exited) !== 0) {
      if (softSuites.includes(suite)) {
        log(
          `eval suite "${suite}": FAILED, recorded with fallback (see evals/${suite}/README.md); not failing the run`,
        );
        continue;
      }
      log(`eval suite "${suite}": failed`);
      failed = true;
    }
  }
  return failed ? 1 : 0;
}

if (import.meta.main) {
  process.exit(await runSuites(import.meta.dir));
}
