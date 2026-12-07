import { test, expect } from "bun:test";
import { loadConfig } from "./config.ts";

test("applies defaults when optional env is absent", () => {
  const config = loadConfig({});
  expect(config).toEqual({ port: 3000, logLevel: "info", dbPath: "data/june.db" });
});

test("throws an error naming the invalid variable", () => {
  expect(() => loadConfig({ PORT: "not-a-number" })).toThrow(/PORT/);
});

test("throws an error naming the variable for an unknown log level", () => {
  expect(() => loadConfig({ LOG_LEVEL: "loud" })).toThrow(/LOG_LEVEL/);
});
