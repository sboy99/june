import { expect, test } from "bun:test";

import { DEFAULT_AFFECT_CONFIG, loadAffectConfig } from "./affect-config.ts";

test("defaults apply when nothing is set, blank counts as unset", () => {
  expect(loadAffectConfig({})).toEqual(DEFAULT_AFFECT_CONFIG);
  expect(loadAffectConfig({ JUNE_AFFECT_MOOD_HALF_LIFE_HOURS: "" })).toEqual(DEFAULT_AFFECT_CONFIG);
});

test("the half-life and the deltas can be set from the environment", () => {
  const config = loadAffectConfig({
    JUNE_AFFECT_MOOD_HALF_LIFE_HOURS: "2",
    JUNE_AFFECT_THUMBS_MOOD_DELTA: "0.3",
  });

  expect(config.moodHalfLifeHours).toBe(2);
  expect(config.deltas.thumbs_up.mood).toBe(0.3);
  expect(config.deltas.thumbs_down.mood).toBe(-0.3);
});

test("the rapport step defaults to 0.02 and can be set from the environment", () => {
  expect(loadAffectConfig({}).rapportDelta).toBe(0.02);
  expect(loadAffectConfig({ JUNE_AFFECT_RAPPORT_DELTA: "0.05" }).rapportDelta).toBe(0.05);
  expect(() => loadAffectConfig({ JUNE_AFFECT_RAPPORT_DELTA: "2" })).toThrow(
    "Invalid configuration: JUNE_AFFECT_RAPPORT_DELTA",
  );
});

test("a bad value fails naming the variable and never echoing the value", () => {
  expect(() => loadAffectConfig({ JUNE_AFFECT_MOOD_HALF_LIFE_HOURS: "-4" })).toThrow(
    "Invalid configuration: JUNE_AFFECT_MOOD_HALF_LIFE_HOURS",
  );
  expect(() => loadAffectConfig({ JUNE_AFFECT_THUMBS_MOOD_DELTA: "oops" })).not.toThrow(/oops/);
});
