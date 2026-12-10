import { expect, test } from "bun:test";
import { join } from "node:path";

import { Glob } from "bun";

const root = join(import.meta.dir, "..");
const FORBIDDEN = /\bDate\.now\(\)|\bnew Date\(|\bcrypto\.randomUUID\(|\brandomUUID\(/;
const SOURCE_DIRS = ["src", "apps", "evals"];
// time.ts is the one place that formats epoch-ms as ISO; fakes.ts builds a fixed-time Date for the fake clock.
const ALLOWED = [/^src\/core\/(time|fakes)\.ts$/, /^src\/platform\//, /^apps\/[^/]+\/main\.ts$/];

const sourceFiles = SOURCE_DIRS.flatMap((dir) => [
  ...new Glob(`${dir}/**/*.ts`).scanSync({ cwd: root }),
]).filter((file) => !file.endsWith(".test.ts") && !ALLOWED.some((pattern) => pattern.test(file)));

test("no non-test file reads the time or mints an id outside src/platform and the composition roots", async () => {
  const offenders: string[] = [];
  for (const file of sourceFiles) {
    if (FORBIDDEN.test(await Bun.file(join(root, file)).text())) offenders.push(file);
  }
  expect(offenders).toEqual([]);
});
