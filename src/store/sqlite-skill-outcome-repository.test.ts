import { afterEach, expect, test } from "bun:test";

import type { Feedback } from "@june/core";

import { JuneDb } from "./june-db.ts";
import { SqliteFeedbackRepository } from "./sqlite-learning-repositories.ts";
import { SqliteSkillOutcomeRepository } from "./sqlite-skill-outcome-repository.ts";
import { SqliteSkillRepository } from "./sqlite-skill-repository.ts";

const dbs: JuneDb[] = [];
afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
});

function setup() {
  const db = JuneDb.open(":memory:");
  dbs.push(db);
  const injections = new SqliteSkillRepository(db);
  const feedback = new SqliteFeedbackRepository(db);
  const inject = (userId: string, turnId: string, skillName: string, version = 1) =>
    injections.record({
      userId,
      turnId,
      traceId: "t",
      skillName,
      version,
      similarity: 0.9,
      injectedAt: "2026-06-01T00:00:00.000Z",
    });
  const rate = (userId: string, turnId: string, kind: Feedback["kind"], id: string) =>
    feedback.insert({
      id,
      userId,
      turnId,
      kind,
      createdAt: "2026-06-01T00:00:01.000Z",
    } as Feedback);
  return { outcomes: new SqliteSkillOutcomeRepository(db), inject, rate };
}

test("counts injected Turns and the Turns a Correction or thumbs-down landed on, once each", async () => {
  const { outcomes, inject, rate } = setup();
  for (const turn of ["a", "b", "c", "d"]) await inject("u", turn, "deploy");
  await rate("u", "a", "thumbs_down", "f1");
  await rate("u", "a", "correction", "f2");
  await rate("u", "b", "correction", "f3");
  await rate("u", "c", "thumbs_up", "f4");
  await rate("u", "d", "re_ask", "f5");

  expect(await outcomes.listOutcomes("u")).toEqual([
    { skillName: "deploy", version: 1, injections: 4, badTurns: 2 },
  ]);
});

test("groups by Skill and Version, and never counts another user's rows", async () => {
  const { outcomes, inject, rate } = setup();
  await inject("u", "a", "deploy", 1);
  await inject("u", "b", "deploy", 2);
  await inject("other", "a", "deploy", 1);
  await rate("other", "a", "thumbs_down", "f1");

  expect(await outcomes.listOutcomes("u")).toEqual([
    { skillName: "deploy", version: 1, injections: 1, badTurns: 0 },
    { skillName: "deploy", version: 2, injections: 1, badTurns: 0 },
  ]);
});
