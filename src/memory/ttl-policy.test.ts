import { expect, test } from "bun:test";

import type { NewMemory } from "@june/core";

import { TtlPolicy } from "./ttl-policy.ts";

const NOW = "2026-06-01T00:00:00.000Z";
const policy = new TtlPolicy(180);
const memory = (overrides: Partial<NewMemory> = {}): NewMemory => ({
  kind: "semantic",
  content: "likes tea",
  importance: 0.5,
  confidence: 0.9,
  provenance: { source: "user", turnId: null, traceId: "t" },
  ...overrides,
});

test("an Episodic memory expires after the episodic TTL", () => {
  expect(policy.expiresAt(memory({ kind: "episodic" }), NOW)).toBe("2026-11-28T00:00:00.000Z");
});

test("an Episodic memory ignores a proposed expiry", () => {
  expect(
    policy.expiresAt(memory({ kind: "episodic", expiresAt: "2030-01-01T00:00:00.000Z" }), NOW),
  ).toBe("2026-11-28T00:00:00.000Z");
});

test("a Semantic memory never expires unless one is proposed", () => {
  expect(policy.expiresAt(memory(), NOW)).toBeNull();
  expect(policy.expiresAt(memory({ expiresAt: null }), NOW)).toBeNull();
});

test("a Semantic memory keeps a proposed expiry within a year", () => {
  expect(policy.expiresAt(memory({ expiresAt: "2026-07-01T00:00:00.000Z" }), NOW)).toBe(
    "2026-07-01T00:00:00.000Z",
  );
});

test("a proposed Semantic expiry is capped at one year", () => {
  expect(policy.expiresAt(memory({ expiresAt: "2099-01-01T00:00:00.000Z" }), NOW)).toBe(
    "2027-06-01T00:00:00.000Z",
  );
});

test("an unreadable proposed expiry gets the one-year cap", () => {
  expect(policy.expiresAt(memory({ expiresAt: "next week" }), NOW)).toBe(
    "2027-06-01T00:00:00.000Z",
  );
});
