import { expect, test } from "bun:test";

import { ModelProviderError } from "./model-provider-error.ts";
import { RetryPolicy } from "./retry-policy.ts";

const OPTIONS = { maxRetries: 2, baseDelayMs: 100, maxDelayMs: 300 };

test("retries 429 and 5xx up to the limit, never other errors", () => {
  const policy = new RetryPolicy(OPTIONS, () => 0.5);
  const rateLimited = new ModelProviderError("limit", 429);
  expect(policy.shouldRetry(0, rateLimited)).toBe(true);
  expect(policy.shouldRetry(1, new ModelProviderError("down", 503))).toBe(true);
  expect(policy.shouldRetry(2, rateLimited)).toBe(false);
  expect(policy.shouldRetry(0, new ModelProviderError("bad key", 401))).toBe(false);
  expect(policy.shouldRetry(0, new ModelProviderError("timed out"))).toBe(false);
  expect(policy.shouldRetry(0, new Error("boom"))).toBe(false);
});

test("backoff doubles per attempt, is capped, and is jittered between zero and the ceiling", () => {
  const half = new RetryPolicy(OPTIONS, () => 0.5);
  expect([0, 1, 2, 5].map((n) => half.delayMs(n))).toEqual([50, 100, 150, 150]);
  expect(new RetryPolicy(OPTIONS, () => 0).delayMs(1)).toBe(0);
});
