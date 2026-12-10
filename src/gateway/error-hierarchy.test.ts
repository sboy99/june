import { expect, test } from "bun:test";

import { ModelError } from "@june/errors";

import {
  EmbedderError,
  embedderErrorForStatus,
  errorForStatus,
  ModelProviderError,
} from "./index.ts";

test("ModelProviderError extends ModelError and keeps its message, name and status", () => {
  const error = errorForStatus(429);

  expect(error).toBeInstanceOf(ModelError);
  expect(error).toBeInstanceOf(ModelProviderError);
  expect(error.message).toBe("Model provider rate limit reached");
  expect(error.name).toBe("ModelProviderError");
  expect(error.status).toBe(429);
  expect(error.retryable).toBe(true);
  expect(errorForStatus(401).retryable).toBe(false);
});

test("EmbedderError extends ModelError and keeps its message, name and status", () => {
  const error = embedderErrorForStatus(503);

  expect(error).toBeInstanceOf(ModelError);
  expect(error).toBeInstanceOf(EmbedderError);
  expect(error.message).toBe("Embedding provider is unavailable");
  expect(error.name).toBe("EmbedderError");
  expect(error.status).toBe(503);
  expect(error.retryable).toBe(true);
});
