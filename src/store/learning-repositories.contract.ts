import { expect, test } from "bun:test";

import type {
  Affect,
  Feedback,
  IAffectRepository,
  IFeedbackRepository,
  IReflectionRunRepository,
  ReflectionRun,
} from "@june/core";

export interface LearningRepositories {
  readonly feedback: IFeedbackRepository;
  readonly affect: IAffectRepository;
  readonly reflectionRuns: IReflectionRunRepository;
}

export const feedbackRecord = (overrides: Partial<Feedback> = {}): Feedback => ({
  id: "f1",
  userId: "local",
  turnId: "turn1",
  kind: "thumbs_up",
  createdAt: "2026-01-01T00:00:00.000Z",
  ...overrides,
});

export const affectRecord = (overrides: Partial<Affect> = {}): Affect => ({
  userId: "local",
  rapport: 0.5,
  trust: 0.6,
  mood: -0.2,
  moodAt: "2026-01-01T00:00:00.000Z",
  causeTurnIds: ["turn1", "turn2"],
  updatedAt: "2026-01-01T00:00:00.000Z",
  ...overrides,
});

export const reflectionRunRecord = (overrides: Partial<ReflectionRun> = {}): ReflectionRun => ({
  id: "r1",
  userId: "local",
  key: "key1",
  status: "running",
  diff: null,
  error: null,
  startedAt: "2026-01-01T00:00:00.000Z",
  finishedAt: null,
  ...overrides,
});

/** Behaviour every Feedback, Affect and Reflection run repository must have. */
export function describeLearningRepositories(
  name: string,
  create: () => Promise<LearningRepositories>,
): void {
  test(`${name}: a stored Feedback is listed for its Turn and owner only`, async () => {
    const { feedback } = await create();
    await feedback.insert(feedbackRecord());

    expect(await feedback.listByTurn("local", "turn1")).toEqual([feedbackRecord()]);
    expect(await feedback.listByTurn("other", "turn1")).toEqual([]);
    expect(await feedback.listByTurn("local", "turn2")).toEqual([]);
  });

  test(`${name}: Feedback since a time lists oldest first for the owner only`, async () => {
    const { feedback } = await create();
    await feedback.insert(
      feedbackRecord({ id: "late", kind: "correction", createdAt: "2026-01-03T00:00:00.000Z" }),
    );
    await feedback.insert(feedbackRecord({ id: "early", createdAt: "2026-01-02T00:00:00.000Z" }));
    await feedback.insert(feedbackRecord({ id: "old", createdAt: "2026-01-01T00:00:00.000Z" }));
    await feedback.insert(
      feedbackRecord({ id: "x", userId: "other", createdAt: "2026-01-02T12:00:00.000Z" }),
    );

    const since = await feedback.listSince("local", "2026-01-02T00:00:00.000Z");

    expect(since.map((f) => f.id)).toEqual(["early", "late"]);
  });

  test(`${name}: deleting a user's Feedback removes theirs and leaves other users' rows`, async () => {
    const { feedback } = await create();
    await feedback.insert(feedbackRecord({ id: "a" }));
    await feedback.insert(feedbackRecord({ id: "b", turnId: "turn2" }));
    await feedback.insert(feedbackRecord({ id: "x", userId: "other" }));

    expect(await feedback.deleteByUser("local")).toBe(2);

    expect(await feedback.listSince("local", "2000-01-01T00:00:00.000Z")).toEqual([]);
    expect((await feedback.listByTurn("other", "turn1")).map((f) => f.id)).toEqual(["x"]);
  });

  test(`${name}: Affect is one row per user that save creates then replaces`, async () => {
    const { affect } = await create();
    expect(await affect.get("local")).toBeNull();

    await affect.save(affectRecord());
    expect(await affect.get("local")).toEqual(affectRecord());

    await affect.save(
      affectRecord({ mood: 0.4, causeTurnIds: ["turn3"], updatedAt: "2026-01-02T00:00:00.000Z" }),
    );
    expect(await affect.get("local")).toEqual(
      affectRecord({ mood: 0.4, causeTurnIds: ["turn3"], updatedAt: "2026-01-02T00:00:00.000Z" }),
    );
  });

  test(`${name}: moving rapport creates neutral Affect, clamps, and a repeated cycle key changes nothing`, async () => {
    const { affect } = await create();
    const at = "2026-01-05T00:00:00.000Z";

    expect(await affect.moveRapport("local", 0.1, "cycle1", at)).toBe(true);
    expect(await affect.get("local")).toEqual({
      userId: "local",
      rapport: 0.6,
      trust: 0.5,
      mood: 0,
      moodAt: at,
      causeTurnIds: [],
      updatedAt: at,
    });
    expect(await affect.moveRapport("local", 0.1, "cycle1", at)).toBe(false);
    expect((await affect.get("local"))?.rapport).toBe(0.6);

    expect(await affect.moveRapport("local", 0.9, "cycle2", at)).toBe(true);
    expect((await affect.get("local"))?.rapport).toBe(1);
  });

  test(`${name}: moving rapport keeps trust, mood and the cause Turns, and the cycle key survives a save`, async () => {
    const { affect } = await create();
    await affect.save(
      affectRecord({ rapport: 0.5, trust: 0.4, mood: -0.3, causeTurnIds: ["turn1"] }),
    );
    await affect.moveRapport("local", -0.1, "cycle1", "2026-01-05T00:00:00.000Z");

    expect(await affect.get("local")).toMatchObject({
      rapport: 0.4,
      trust: 0.4,
      mood: -0.3,
      causeTurnIds: ["turn1"],
    });

    await affect.save(affectRecord({ rapport: 0.4, mood: 0.1 }));
    expect(await affect.moveRapport("local", -0.1, "cycle1", "2026-01-06T00:00:00.000Z")).toBe(
      false,
    );
  });

  test(`${name}: applying Feedback decays mood, adds the deltas, clamps, and creates neutral Affect when there is none`, async () => {
    const { affect } = await create();
    const change = {
      trustDelta: 0.1,
      moodDelta: 0.2,
      moodHalfLifeHours: 6,
      turnId: "t1",
      at: "2026-01-01T00:00:00.000Z",
    };

    const created = await affect.applyFeedback("local", change);
    expect(created).toEqual({
      userId: "local",
      rapport: 0.5,
      trust: 0.6,
      mood: 0.2,
      moodAt: change.at,
      causeTurnIds: ["t1"],
      updatedAt: change.at,
    });

    const later = await affect.applyFeedback("local", {
      ...change,
      trustDelta: 0.9,
      moodDelta: 0,
      turnId: "t2",
      at: "2026-01-01T06:00:00.000Z",
    });
    expect(later.trust).toBe(1);
    expect(later.mood).toBeCloseTo(0.1, 6);
    expect(later.causeTurnIds).toEqual(["t2"]);
    expect(await affect.get("local")).toEqual(later);
  });

  test(`${name}: applying Feedback never undoes a rapport move, in either order`, async () => {
    const { affect } = await create();
    const at = "2026-01-05T00:00:00.000Z";
    const change = { trustDelta: -0.05, moodDelta: -0.1, moodHalfLifeHours: 6, turnId: "t1", at };

    await affect.applyFeedback("local", change);
    await affect.moveRapport("local", 0.1, "cycle1", at);
    await affect.applyFeedback("local", { ...change, turnId: "t2" });

    expect(await affect.get("local")).toMatchObject({ rapport: 0.6, causeTurnIds: ["t2"] });
    expect(await affect.moveRapport("local", 0.1, "cycle1", at)).toBe(false);
  });

  test(`${name}: Affect never crosses users, and a reset removes only the owner's row`, async () => {
    const { affect } = await create();
    await affect.save(affectRecord());
    await affect.save(affectRecord({ userId: "other", trust: 0.1 }));

    expect(await affect.delete("local")).toBe(true);
    expect(await affect.delete("local")).toBe(false);

    expect(await affect.get("local")).toBeNull();
    expect((await affect.get("other"))?.trust).toBe(0.1);
  });

  test(`${name}: a Reflection run is found by key and by id for its owner only`, async () => {
    const { reflectionRuns } = await create();
    expect(await reflectionRuns.start(reflectionRunRecord())).toBe(true);

    expect(await reflectionRuns.findByKey("local", "key1")).toEqual(reflectionRunRecord());
    expect(await reflectionRuns.findById("local", "r1")).toEqual(reflectionRunRecord());
    expect(await reflectionRuns.findByKey("other", "key1")).toBeNull();
    expect(await reflectionRuns.findById("other", "r1")).toBeNull();
  });

  test(`${name}: starting a second run with the same key for a user is refused and keeps the first`, async () => {
    const { reflectionRuns } = await create();
    await reflectionRuns.start(reflectionRunRecord());

    expect(await reflectionRuns.start(reflectionRunRecord({ id: "r2" }))).toBe(false);
    expect(await reflectionRuns.start(reflectionRunRecord({ id: "r3", userId: "other" }))).toBe(
      true,
    );

    expect((await reflectionRuns.listByUser("local")).map((r) => r.id)).toEqual(["r1"]);
  });

  test(`${name}: finishing a run stores its diff once, and only for the owner`, async () => {
    const { reflectionRuns } = await create();
    await reflectionRuns.start(reflectionRunRecord());
    const outcome = {
      status: "done" as const,
      diff: { added: ["m2"], superseded: ["m1"], forgotten: [] },
      error: null,
      finishedAt: "2026-01-01T00:01:00.000Z",
    };

    expect(await reflectionRuns.finish("other", "r1", outcome)).toBe(false);
    expect(await reflectionRuns.finish("local", "r1", outcome)).toBe(true);
    expect(
      await reflectionRuns.finish("local", "r1", {
        ...outcome,
        status: "failed",
        diff: null,
        error: "late",
      }),
    ).toBe(false);

    expect(await reflectionRuns.findByKey("local", "key1")).toEqual(
      reflectionRunRecord({ ...outcome }),
    );
  });

  test(`${name}: Reflection runs list newest first for the owner`, async () => {
    const { reflectionRuns } = await create();
    await reflectionRuns.start(
      reflectionRunRecord({ id: "old", key: "k1", startedAt: "2026-01-01T00:00:00.000Z" }),
    );
    await reflectionRuns.start(
      reflectionRunRecord({ id: "new", key: "k2", startedAt: "2026-01-02T00:00:00.000Z" }),
    );
    await reflectionRuns.start(reflectionRunRecord({ id: "x", key: "k3", userId: "other" }));

    expect((await reflectionRuns.listByUser("local")).map((r) => r.id)).toEqual(["new", "old"]);
  });
}
