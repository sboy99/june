import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { JuneDb } from "./june-db.ts";
import {
  affectRecord,
  describeLearningRepositories,
  feedbackRecord,
  reflectionRunRecord,
} from "./learning-repositories.contract.ts";
import {
  SqliteAffectRepository,
  SqliteFeedbackRepository,
  SqliteReflectionRunRepository,
} from "./sqlite-learning-repositories.ts";

const dirs: string[] = [];
const dbs: JuneDb[] = [];

function openDb(): JuneDb {
  const dir = mkdtempSync(join(tmpdir(), "june-learning-"));
  dirs.push(dir);
  const db = JuneDb.open(join(dir, "j.db"));
  dbs.push(db);
  return db;
}

afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describeLearningRepositories("sqlite", async () => {
  const db = openDb();
  return {
    feedback: new SqliteFeedbackRepository(db),
    affect: new SqliteAffectRepository(db),
    reflectionRuns: new SqliteReflectionRunRepository(db),
  };
});

test("the learning migration creates feedback, affect and reflection_runs with a required user_id, and memories.last_recalled_at", () => {
  const db = openDb();

  expect(db.columns("feedback")).toEqual(
    expect.arrayContaining(["id", "user_id", "turn_id", "kind", "created_at"]),
  );
  expect(db.columns("affect")).toEqual(
    expect.arrayContaining([
      "user_id",
      "rapport",
      "trust",
      "mood",
      "mood_at",
      "cause_turn_ids",
      "updated_at",
    ]),
  );
  expect(db.columns("reflection_runs")).toEqual(
    expect.arrayContaining([
      "id",
      "user_id",
      "key",
      "status",
      "diff",
      "error",
      "started_at",
      "finished_at",
    ]),
  );
  expect(db.columns("memories")).toContain("last_recalled_at");
});

test("a Feedback, Affect or Reflection run without a user is rejected", async () => {
  const db = openDb();
  const feedback = new SqliteFeedbackRepository(db);
  const affect = new SqliteAffectRepository(db);
  const runs = new SqliteReflectionRunRepository(db);

  const noUser = <T>(record: T): T => ({ ...record, userId: undefined }) as unknown as T;

  await expect(feedback.insert(noUser(feedbackRecord()))).rejects.toThrow();
  await expect(affect.save(noUser(affectRecord()))).rejects.toThrow();
  await expect(runs.start(noUser(reflectionRunRecord()))).rejects.toThrow();
});
