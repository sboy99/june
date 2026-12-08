import { expect, test } from "bun:test";
import { DEFAULT_AFFECT_CONFIG } from "@june/config";
import type { Affect, FeedbackKind } from "@june/core";
import { InMemoryAffectRepository } from "@june/store";
import { AffectTracker } from "./affect-tracker.ts";

const START = Date.parse("2026-01-01T00:00:00.000Z");
const HOUR_MS = 3_600_000;
const HALF_LIFE_MS = DEFAULT_AFFECT_CONFIG.moodHalfLifeHours * HOUR_MS;

function setup() {
  let now = START;
  const repo = new InMemoryAffectRepository();
  const tracker = new AffectTracker({ affect: repo, config: DEFAULT_AFFECT_CONFIG, clock: () => now });
  return {
    repo,
    tracker,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

test("a user with no Feedback has no Affect", async () => {
  const { tracker } = setup();

  expect(await tracker.current("me")).toBeNull();
});

test("thumbs up raises trust and mood and stores the cause Turn", async () => {
  const { tracker } = setup();

  await tracker.applyFeedback("me", "thumbs_up", "turn1");

  const affect = await tracker.current("me");
  expect(affect?.trust).toBeCloseTo(0.5 + DEFAULT_AFFECT_CONFIG.deltas.thumbs_up.trust);
  expect(affect?.mood).toBeCloseTo(DEFAULT_AFFECT_CONFIG.deltas.thumbs_up.mood);
  expect(affect?.causeTurnIds).toEqual(["turn1"]);
});

test("each Feedback kind moves only the dimensions the spec names", async () => {
  const cases: readonly [FeedbackKind, { trust: number; mood: number }][] = [
    ["thumbs_down", { trust: -1, mood: -1 }],
    ["correction", { trust: -1, mood: 0 }],
    ["re_ask", { trust: 0, mood: -1 }],
    ["abandon", { trust: 0, mood: -1 }],
  ];

  for (const [kind, signs] of cases) {
    const { tracker } = setup();
    await tracker.applyFeedback("me", kind, "t");
    const affect = await tracker.current("me");
    expect(Math.sign((affect?.trust ?? 0) - 0.5)).toBe(signs.trust);
    expect(Math.sign(affect?.mood ?? 0)).toBe(signs.mood);
    expect(affect?.rapport).toBe(0.5);
  }
});

test("values stay inside their ranges however much Feedback arrives", async () => {
  const { tracker } = setup();

  for (let i = 0; i < 100; i++) await tracker.applyFeedback("me", "thumbs_up", `t${i}`);
  const high = await tracker.current("me");
  for (let i = 0; i < 300; i++) await tracker.applyFeedback("me", "thumbs_down", `t${i}`);
  const low = await tracker.current("me");

  expect(high?.trust).toBe(1);
  expect(high?.mood).toBe(1);
  expect(low?.trust).toBe(0);
  expect(low?.mood).toBe(-1);
});

test("mood halves after one half-life and trust does not decay", async () => {
  const { tracker, advance } = setup();
  await tracker.applyFeedback("me", "thumbs_up", "turn1");
  const fresh = await tracker.current("me");

  advance(HALF_LIFE_MS);
  const later = await tracker.current("me");

  expect(later?.mood).toBeCloseTo((fresh?.mood ?? 0) / 2);
  expect(later?.trust).toBe(fresh?.trust ?? -1);
});

test("a new Feedback builds on the decayed mood, not the stored one", async () => {
  const { tracker, advance } = setup();
  await tracker.applyFeedback("me", "thumbs_up", "t1");
  const stored = (await tracker.current("me"))?.mood ?? 0;
  advance(HALF_LIFE_MS);

  await tracker.applyFeedback("me", "re_ask", "t2");

  const mood = (await tracker.current("me"))?.mood ?? 0;
  expect(mood).toBeCloseTo(stored / 2 + DEFAULT_AFFECT_CONFIG.deltas.re_ask.mood);
});

test("reset removes the Affect and one user's reset never touches another's", async () => {
  const { tracker } = setup();
  await tracker.applyFeedback("me", "thumbs_up", "t1");
  await tracker.applyFeedback("other", "thumbs_up", "t2");

  const removed = await tracker.reset("me");

  expect(removed).toBe(true);
  expect(await tracker.current("me")).toBeNull();
  expect((await tracker.current("other"))?.causeTurnIds).toEqual(["t2"]);
  expect(await tracker.reset("me")).toBe(false);
});

test("the stored row keeps the mood as last set, with its time", async () => {
  const { tracker, repo, advance } = setup();
  await tracker.applyFeedback("me", "thumbs_up", "t1");
  advance(HALF_LIFE_MS);

  await tracker.current("me");

  const row: Affect | null = await repo.get("me");
  expect(row?.mood).toBeCloseTo(DEFAULT_AFFECT_CONFIG.deltas.thumbs_up.mood);
  expect(row?.moodAt).toBe(new Date(START).toISOString());
});
