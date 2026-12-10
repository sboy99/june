import { expect, test } from "bun:test";

import { forgetLearningState } from "./forget-learning.ts";
import { FakeAffectRepository, FakeFeedbackRepository } from "./test-fakes.ts";

const AT = "2026-01-01T00:00:00.000Z";

test("a full forget removes the user's Feedback and Affect and no one else's", async () => {
  const feedback = new FakeFeedbackRepository();
  const affect = new FakeAffectRepository();
  for (const userId of ["me", "other"]) {
    await feedback.insert({
      id: `f-${userId}`,
      userId,
      turnId: "t",
      kind: "thumbs_up",
      createdAt: AT,
    });
    await affect.save({
      userId,
      rapport: 0.5,
      trust: 0.5,
      mood: 0,
      moodAt: AT,
      causeTurnIds: ["t"],
      updatedAt: AT,
    });
  }

  const result = await forgetLearningState({ feedback, affect }, "me");

  expect(result).toEqual({ feedbackRemoved: 1, affectRemoved: true });
  expect(await feedback.listSince("me", AT)).toEqual([]);
  expect(await affect.get("me")).toBeNull();
  expect(await feedback.listSince("other", AT)).toHaveLength(1);
  expect(await affect.get("other")).not.toBeNull();
});
