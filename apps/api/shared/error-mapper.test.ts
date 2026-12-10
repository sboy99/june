import { expect, test } from "bun:test";

import {
  BudgetExceededError,
  ConfigError,
  GuardDeniedError,
  JuneError,
  ModelError,
  ToolError,
} from "@june/errors";

import { toApiError, toCliMessage } from "./error-mapper.ts";

test("maps each JuneError to its status and userMessage", () => {
  expect(toApiError(new GuardDeniedError("x"))).toEqual({
    status: 422,
    body: { error: "A safety check blocked this request." },
  });
  expect(toApiError(new BudgetExceededError("x"))).toEqual({
    status: 429,
    body: { error: "This request used up its budget." },
  });
  expect(toApiError(new ToolError("x"))).toEqual({
    status: 500,
    body: { error: "A tool call failed." },
  });
  expect(toApiError(new ConfigError("x"))).toEqual({
    status: 500,
    body: { error: "June is misconfigured." },
  });
});

test("a model error is 502, or 503 when it can be retried", () => {
  expect(toApiError(new ModelError("x")).status).toBe(502);
  expect(toApiError(new ModelError("x", { retryable: true })).status).toBe(503);
});

test("a raw Error becomes a generic 500 and never echoes its message", () => {
  const mapped = toApiError(new Error("db password is hunter2"));

  expect(mapped).toEqual({ status: 500, body: { error: "Internal server error." } });
});

test("a thrown non-Error becomes the same generic 500", () => {
  expect(toApiError("boom sk-secret")).toEqual({
    status: 500,
    body: { error: "Internal server error." },
  });
});

test("the CLI message is the userMessage, or a generic line for any other error", () => {
  expect(toCliMessage(new ConfigError("LOG_LEVEL is bad"))).toBe("June is misconfigured.");
  expect(toCliMessage(new Error("raw detail"))).toBe("Something went wrong.");
});

test("a tool or config error is a 500 that shows only its userMessage, never its log message", () => {
  const tool = toApiError(new ToolError("tool leaked sk-secret"));
  const config = toApiError(new ConfigError("DB_URL=postgres://u:p@h", { variables: ["DB_URL"] }));

  expect(tool).toEqual({ status: 500, body: { error: "A tool call failed." } });
  expect(config).toEqual({ status: 500, body: { error: "June is misconfigured." } });
});

test("a bare JuneError with an unknown code is a 500 showing its userMessage", () => {
  const error = new JuneError("internal detail", {
    code: "other",
    retryable: false,
    userMessage: "Fixed text.",
  });

  expect(toApiError(error)).toEqual({ status: 500, body: { error: "Fixed text." } });
});
