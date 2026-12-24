import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";

import { FakeModelGateway } from "@june/gateway";
import { PromptRegistry } from "@june/prompts";
import { JuneDb } from "@june/store";

import { liveEnabled } from "../run.ts";
import { createEvalApp } from "../support/eval-app.ts";
import { chatTurn } from "../support/extraction.ts";
import { createLearningWorker, seedSemantic } from "../support/learning.ts";
import { liveGateway } from "../support/live-models.ts";

const USER_ID = "live-corrector";
const PROMPTS_DIR = join(import.meta.dir, "../../prompts");
const TIMEOUT_MS = 120_000;
const USAGE = { type: "usage", model: "fake", usage: { inputTokens: 1, outputTokens: 1 } } as const;
const REPLY = [{ type: "delta", text: "Noted." }, USAGE] as const;

const dbs: JuneDb[] = [];
afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
});

// Exit criterion 11. Needs JUNE_LLM_* (and JUNE_LLM_MODEL_SMALL): the real small model reflects on a Window that
// holds a Correction. Records 1 or 0 in last-correction-score.json; not part of the blocking tier.
test.skipIf(!liveEnabled())(
  "a real small model supersedes a seeded Correction",
  async () => {
    const db = JuneDb.open(":memory:");
    dbs.push(db);
    const evalApp = await createEvalApp({
      db,
      userId: USER_ID,
      gateway: FakeModelGateway.steps([REPLY, REPLY]),
    });
    await seedSemantic(evalApp, USER_ID, "city", "The user lives in Pune.");
    await chatTurn(evalApp, "Can you suggest a weekend plan near me?");
    const correcting = await chatTurn(
      evalApp,
      "No, I do not live in Pune any more. I live in Mumbai now.",
    );
    await evalApp.feedback.insert({
      id: "fb-live",
      userId: USER_ID,
      turnId: correcting.turnId,
      kind: "correction",
      createdAt: new Date().toISOString(),
    });
    const worker = createLearningWorker({
      db,
      reflection: liveGateway(),
      prompts: new PromptRegistry(PROMPTS_DIR),
    });

    await worker.reflection!.trigger.sweep();
    await worker.runner.drain();

    const old = await evalApp.memories.findById(USER_ID, "city");
    const superseded = old?.supersededBy != null;
    await Bun.write(
      join(import.meta.dir, "last-correction-score.json"),
      `${JSON.stringify({ superseded, score: superseded ? 1 : 0, writtenAt: new Date().toISOString() })}\n`,
    );
    expect(superseded).toBe(true);
  },
  TIMEOUT_MS,
);
