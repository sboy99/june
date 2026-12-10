import { expect, test } from "bun:test";

import { loadGatewayResilienceConfig } from "./gateway-resilience-config.ts";

test("defaults apply when nothing is set", () => {
  expect(loadGatewayResilienceConfig({})).toEqual({
    deadlineMs: 120_000,
    breaker: { failureThreshold: 3, cooldownMs: 30_000 },
    retry: { maxRetries: 2, baseDelayMs: 200, maxDelayMs: 2_000 },
  });
});

test("values come from the environment, and blank counts as unset", () => {
  const config = loadGatewayResilienceConfig({
    JUNE_MODEL_DEADLINE_MS: "5000",
    JUNE_MODEL_BREAKER_FAILURES: "5",
    JUNE_MODEL_BREAKER_COOLDOWN_MS: "1000",
    JUNE_MODEL_RETRIES: "0",
    JUNE_MODEL_RETRY_BASE_MS: "10",
    JUNE_MODEL_RETRY_MAX_MS: "50",
  });
  expect(config).toEqual({
    deadlineMs: 5000,
    breaker: { failureThreshold: 5, cooldownMs: 1000 },
    retry: { maxRetries: 0, baseDelayMs: 10, maxDelayMs: 50 },
  });
  expect(loadGatewayResilienceConfig({ JUNE_MODEL_DEADLINE_MS: "" }).deadlineMs).toBe(120_000);
});

test("a bad value names its variable and never echoes the value", () => {
  expect(() => loadGatewayResilienceConfig({ JUNE_MODEL_DEADLINE_MS: "-1" })).toThrow(
    "JUNE_MODEL_DEADLINE_MS",
  );
  expect(() => loadGatewayResilienceConfig({ JUNE_MODEL_BREAKER_FAILURES: "0" })).toThrow(
    "JUNE_MODEL_BREAKER_FAILURES",
  );
  expect(() => loadGatewayResilienceConfig({ JUNE_MODEL_RETRIES: "secret-x" })).toThrow(
    /^Invalid configuration: JUNE_MODEL_RETRIES$/,
  );
});
