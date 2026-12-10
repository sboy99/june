import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { PromptRegistry } from "./prompt-registry.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function promptDir(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "june-prompts-"));
  dirs.push(dir);
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, `${name}.md`), text);
  return dir;
}

test("returns the file text with a content-hash version id", () => {
  const registry = new PromptRegistry(promptDir({ extractor: "Extract facts." }));

  const prompt = registry.get("extractor");

  expect(prompt.text).toBe("Extract facts.");
  // The first 12 hex characters of sha256("Extract facts."), from `shasum -a 256`.
  expect(prompt.versionId).toBe("6cbf18d76e0a");
});

test("the same text gives the same version id and different text gives another", () => {
  const dir = promptDir({ a: "same", b: "same", c: "other" });
  const registry = new PromptRegistry(dir);

  expect(registry.get("a").versionId).toBe(registry.get("b").versionId);
  expect(registry.get("c").versionId).not.toBe(registry.get("a").versionId);
});

test("changing the prompt file changes the version id on the next get", () => {
  const dir = promptDir({ extractor: "v1" });
  const registry = new PromptRegistry(dir);
  const before = registry.get("extractor");

  writeFileSync(join(dir, "extractor.md"), "v2");
  const after = registry.get("extractor");

  expect(after.text).toBe("v2");
  expect(after.versionId).not.toBe(before.versionId);
});

test("an unknown prompt name throws and names the prompt", () => {
  const registry = new PromptRegistry(promptDir({}));

  expect(() => registry.get("missing")).toThrow(/missing/);
});

test("a name that would leave the prompts folder is refused", () => {
  const registry = new PromptRegistry(promptDir({}));

  expect(() => registry.get("../secrets")).toThrow(/invalid prompt name/i);
});
