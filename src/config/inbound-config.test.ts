import { expect, test } from "bun:test";

import { loadInboundConfig } from "./inbound-config.ts";

test("defaults are 30 requests a minute, burst 10 and a 24 hour key TTL", () => {
  expect(loadInboundConfig({})).toEqual({
    rate: { perMinute: 30, burst: 10 },
    idempotencyTtlMs: 86_400_000,
    webOrigin: "http://localhost:5173",
  });
});

test("values come from the environment, and blank counts as unset", () => {
  const config = loadInboundConfig({
    JUNE_RATE_LIMIT_PER_MIN: "60",
    JUNE_RATE_LIMIT_BURST: "20",
    JUNE_IDEMPOTENCY_TTL_MS: "1000",
    JUNE_WEB_ORIGIN: "https://june.example",
  });

  expect(config).toEqual({
    rate: { perMinute: 60, burst: 20 },
    idempotencyTtlMs: 1000,
    webOrigin: "https://june.example",
  });
  expect(loadInboundConfig({ JUNE_RATE_LIMIT_BURST: "" }).rate.burst).toBe(10);
});

test("every bad variable is named and no value is echoed", () => {
  const run = () =>
    loadInboundConfig({ JUNE_RATE_LIMIT_PER_MIN: "0", JUNE_IDEMPOTENCY_TTL_MS: "secret-x" });

  expect(run).toThrow("JUNE_RATE_LIMIT_PER_MIN");
  expect(run).toThrow("JUNE_IDEMPOTENCY_TTL_MS");
  expect(run).not.toThrow("secret-x");
});

test("a web origin that no browser would send is rejected", () => {
  for (const origin of ["http://localhost:5173/", "localhost:5173", "*"])
    expect(() => loadInboundConfig({ JUNE_WEB_ORIGIN: origin })).toThrow("JUNE_WEB_ORIGIN");
});
