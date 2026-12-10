import { expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join } from "node:path";

import { Glob } from "bun";

const root = join(import.meta.dir, "..");
const SOURCE_DIRS = ["src", "apps"];
const sourceFiles = SOURCE_DIRS.flatMap((dir) => [
  ...new Glob(`${dir}/**/*.ts`).scanSync({ cwd: root }),
]).filter((file) => !file.endsWith(".test.ts") && !file.startsWith("src/prompts/"));

/** A system message whose content is a string or template literal written in place. */
const INLINE_SYSTEM_PROMPT = /role:\s*"system"[^}]*content:\s*(?:["']|`(?!\$\{))/;
const PROMPT_LOOKUP = /\bprompts\.get\("([a-z0-9-]+)"\)/g;

test("no module holds inline system prompt text", async () => {
  const offenders: string[] = [];
  for (const file of sourceFiles) {
    if (INLINE_SYSTEM_PROMPT.test(await Bun.file(join(root, file)).text())) offenders.push(file);
  }
  expect(offenders).toEqual([]);
});

test("every prompt a module asks for has a file in prompts/", async () => {
  const files = new Set(
    readdirSync(join(root, "prompts")).map((name) => name.replace(/\.md$/, "")),
  );
  const asked = new Set<string>();
  for (const file of sourceFiles) {
    for (const match of (await Bun.file(join(root, file)).text()).matchAll(PROMPT_LOOKUP))
      asked.add(match[1]!);
  }
  expect([...asked].filter((name) => !files.has(name))).toEqual([]);
  expect(asked.size).toBeGreaterThanOrEqual(7);
});
