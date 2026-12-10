import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { JuneDb } from "./june-db.ts";
import { describeSkillRepository } from "./skill-repository.contract.ts";
import { SqliteSkillRepository } from "./sqlite-skill-repository.ts";

const dirs: string[] = [];
const dbs: JuneDb[] = [];

function openDb(): JuneDb {
  const dir = mkdtempSync(join(tmpdir(), "june-skills-"));
  dirs.push(dir);
  const db = JuneDb.open(join(dir, "j.db"));
  dbs.push(db);
  return db;
}

afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describeSkillRepository("sqlite", async () => new SqliteSkillRepository(openDb()));

test("the skills migration creates the index tables with a required user_id", async () => {
  const db = openDb();

  expect(db.columns("skills")).toEqual(
    expect.arrayContaining([
      "user_id",
      "name",
      "status",
      "active_version",
      "created_at",
      "updated_at",
    ]),
  );
  expect(db.columns("skill_versions")).toEqual(
    expect.arrayContaining([
      "user_id",
      "skill_name",
      "version",
      "git_sha",
      "tool_ceiling",
      "eval_score",
      "created_at",
    ]),
  );
  const repo = new SqliteSkillRepository(db);
  const noUser = {
    userId: undefined,
    name: "x",
    status: "draft",
    activeVersion: null,
    createdAt: "t",
    updatedAt: "t",
  } as unknown as Parameters<typeof repo.save>[0];
  await expect(repo.save(noUser)).rejects.toThrow();
});
