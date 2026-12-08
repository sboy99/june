import { expect, test } from "bun:test";
import type { Affect } from "@june/core";
import { toneHintFor } from "./tone-hint.ts";

const affect = (over: Partial<Affect>): Affect => ({
  userId: "me",
  rapport: 0.5,
  trust: 0.5,
  mood: 0,
  moodAt: "2026-01-01T00:00:00.000Z",
  causeTurnIds: [],
  updatedAt: "2026-01-01T00:00:00.000Z",
  ...over,
});

test("a user with no Affect gets no hint", () => {
  expect(toneHintFor(null)).toBeNull();
});

test("a hint is one short line with no digits, for any state", () => {
  const states = [affect({}), affect({ mood: 1, trust: 1, rapport: 1 }), affect({ mood: -1, trust: 0, rapport: 0 })];

  for (const state of states) {
    const hint = toneHintFor(state);
    expect(hint).not.toBeNull();
    expect(hint).not.toMatch(/\d/);
    expect(hint).not.toMatch(/\n/);
    expect((hint ?? "").length).toBeLessThan(300);
  }
});

test("a low mood asks for a gentler tone and a high mood for a warmer one", () => {
  expect(toneHintFor(affect({ mood: -0.8 }))).toContain("gentle");
  expect(toneHintFor(affect({ mood: 0.8 }))).toContain("warm");
});

test("the hint says it changes tone only", () => {
  expect(toneHintFor(affect({}))).toContain("Tone only");
});
