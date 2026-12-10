import { expect, test } from "bun:test";

import { loadMemoryWriteConfig } from "./memory-write-config.ts";

test("defaults to a 180-day episodic TTL and a 500-character cap", () => {
  expect(loadMemoryWriteConfig({})).toEqual({ episodicTtlDays: 180, maxChars: 500 });
});

test("reads both variables", () => {
  expect(
    loadMemoryWriteConfig({ JUNE_EPISODIC_TTL_DAYS: "30", JUNE_MEMORY_MAX_CHARS: "1000" }),
  ).toEqual({
    episodicTtlDays: 30,
    maxChars: 1000,
  });
});

test("treats blank values as unset", () => {
  expect(loadMemoryWriteConfig({ JUNE_EPISODIC_TTL_DAYS: "", JUNE_MEMORY_MAX_CHARS: "" })).toEqual({
    episodicTtlDays: 180,
    maxChars: 500,
  });
});

test.each([
  ["JUNE_EPISODIC_TTL_DAYS", "0"],
  ["JUNE_EPISODIC_TTL_DAYS", "1.5"],
  ["JUNE_MEMORY_MAX_CHARS", "-1"],
  ["JUNE_MEMORY_MAX_CHARS", "lots"],
])("fails naming %s=%s without echoing it", (name, value) => {
  expect(() => loadMemoryWriteConfig({ [name]: value })).toThrow(
    new Error(`Invalid configuration: ${name}`),
  );
});
