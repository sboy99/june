import { expect, test } from "bun:test";

import { loadReflectionConfig } from "./reflection-config.ts";

test("defaults to a Window of 10 Turns and a 10 minute idle timeout", () => {
  expect(loadReflectionConfig({})).toEqual({ windowTurns: 10, idleMs: 600_000 });
});

test("reads both variables, treating blanks as unset", () => {
  expect(
    loadReflectionConfig({ JUNE_REFLECTION_TURNS: "4", JUNE_REFLECTION_IDLE_MINUTES: "" }),
  ).toEqual({
    windowTurns: 4,
    idleMs: 600_000,
  });
});

test("fails naming the bad variable without echoing its value", () => {
  expect(() => loadReflectionConfig({ JUNE_REFLECTION_TURNS: "0" })).toThrow(
    new Error("Invalid configuration: JUNE_REFLECTION_TURNS"),
  );
});
