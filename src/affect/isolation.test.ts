import { expect, test } from "bun:test";

import { Glob } from "bun";

const GUARDED_DIRS = [
  "src/guard",
  "src/loop",
  "src/tools",
  "src/approvals",
  "src/config/policy.ts",
];
const AFFECT_IMPORT = /@june\/affect|\bAffect\b|IToneSource|toneHint/;

test("Gate 2, the Policy and the Loop never read Affect", async () => {
  const offenders: string[] = [];
  for (const target of GUARDED_DIRS) {
    const pattern = target.endsWith(".ts") ? target : `${target}/**/*.ts`;
    for await (const file of new Glob(pattern).scan(".")) {
      if (file.endsWith(".test.ts")) continue;
      if (AFFECT_IMPORT.test(await Bun.file(file).text())) offenders.push(file);
    }
  }

  expect(offenders).toEqual([]);
});
