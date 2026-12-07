import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

export const EVAL_SUITES: readonly string[] = [
  "qa",
  "redteam",
  "tasks",
  "injection",
  "recall",
  "skills",
  "platform",
];

const TEST_FILE_PATTERN = /\.(test|spec)\.[cm]?[jt]sx?$/;

function hasTestFile(dir: string): boolean {
  return readdirSync(dir).some(
    (name) => TEST_FILE_PATTERN.test(name) && statSync(join(dir, name)).isFile(),
  );
}

/** Runs each suite with `bun test`. Returns 0 only if every suite exists, has a test file and passes. */
export async function runSuites(
  evalsDir: string,
  suites: readonly string[] = EVAL_SUITES,
): Promise<number> {
  let failed = false;
  for (const suite of suites) {
    const dir = join(evalsDir, suite);
    if (!existsSync(dir) || !hasTestFile(dir)) {
      process.stderr.write(`eval suite "${suite}": missing directory or no test file\n`);
      failed = true;
      continue;
    }
    const proc = Bun.spawn([process.execPath, "test"], {
      cwd: dir,
      stdout: "inherit",
      stderr: "inherit",
    });
    if ((await proc.exited) !== 0) {
      process.stderr.write(`eval suite "${suite}": failed\n`);
      failed = true;
    }
  }
  return failed ? 1 : 0;
}

if (import.meta.main) {
  process.exit(await runSuites(import.meta.dir));
}
