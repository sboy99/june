import { expect, test } from "bun:test";

import {
  BudgetExceededError,
  ConfigError,
  GuardDeniedError,
  JuneError,
  ModelError,
  ToolError,
} from "./index.ts";

test("every typed error is a JuneError carrying code, retryable and userMessage", () => {
  const errors = [
    new ModelError("m", { retryable: true }),
    new ToolError("t"),
    new GuardDeniedError("g"),
    new BudgetExceededError("b"),
    new ConfigError("c"),
  ];

  for (const error of errors) {
    expect(error).toBeInstanceOf(JuneError);
    expect(error).toBeInstanceOf(Error);
    expect(typeof error.userMessage).toBe("string");
    expect(typeof error.retryable).toBe("boolean");
  }
  expect(errors.map((e) => e.code)).toEqual([
    "model_error",
    "tool_error",
    "guard_denied",
    "budget_exceeded",
    "config_error",
  ]);
  expect(errors[0]!.retryable).toBe(true);
  expect(errors[1]!.retryable).toBe(false);
});

test("the user message is fixed text, not the internal message", () => {
  const error = new ToolError("secret sk-abc in internal detail");

  expect(error.userMessage).not.toContain("sk-abc");
  expect(error.message).toBe("secret sk-abc in internal detail");
});
