// S1b exit 6, part 1 (hard Eval): every table with a `user_id` column must be claimed by an
// IUserDataSource (or be tombstoned, ADR-0010). A later stage that adds a user table and forgets to
// register it fails here.
import { afterEach, expect, test } from "bun:test";

import { createUserDataSources } from "@app/api/shared/user-data.ts";
import { fakeClock, fakeIds, type IUserDataSource } from "@june/core";
import {
  JuneDb,
  SqliteAuditLog,
  SqliteMemoryRepository,
  SqliteSkillRepository,
  TOMBSTONED_TABLES,
} from "@june/store";

const dbs: JuneDb[] = [];
afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
});

function open(): JuneDb {
  const db = JuneDb.open(":memory:");
  dbs.push(db);
  return db;
}

/** The production sources, built exactly as `apps/api/main.ts` builds them. */
function productionSources(db: JuneDb): readonly IUserDataSource[] {
  const memories = new SqliteMemoryRepository(db);
  const skills = new SqliteSkillRepository(db);
  return createUserDataSources({
    db,
    audit: new SqliteAuditLog(db),
    admin: { list: async () => [], forget: async () => {}, forgetAll: async () => 0 },
    memories,
    skills,
    skillFiles: { read: async () => null },
    skillsDir: "/nonexistent",
    workspaceRoot: "/nonexistent",
    clock: fakeClock(0),
    ids: fakeIds(),
  });
}

/** Every real table whose columns include `user_id`, found by reading the live schema. */
function tablesWithUserId(db: JuneDb): string[] {
  return db
    .all<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
    )
    .map((row) => row.name)
    .filter((name) => db.columns(name).includes("user_id"));
}

/** The tables with a `user_id` column that nothing claims. */
function unclaimed(db: JuneDb, sources: readonly IUserDataSource[]): string[] {
  const claimed = new Set([...sources.flatMap((source) => source.tables), ...TOMBSTONED_TABLES]);
  return tablesWithUserId(db).filter((table) => !claimed.has(table));
}

test("every table with a user_id column is claimed by an IUserDataSource or tombstoned", () => {
  const db = open();

  const found = tablesWithUserId(db);

  expect(found.length).toBeGreaterThan(15);
  expect(found).toContain("audit_log");
  expect(found).toContain("memories");
  expect(unclaimed(db, productionSources(db))).toEqual([]);
});

test("the walk fails when a source is dropped, naming the tables it left behind", () => {
  const db = open();
  const withoutLearning = productionSources(db).filter((source) => source.name !== "learning");

  expect(unclaimed(db, withoutLearning)).toEqual(["affect", "feedback", "reflection_runs"]);
});

test("the walk fails for a table a later stage adds without registering it", () => {
  const db = open();
  db.exec("CREATE TABLE future_things (id text PRIMARY KEY, user_id text NOT NULL)");

  expect(unclaimed(db, productionSources(db))).toEqual(["future_things"]);
});

test("every source name is unique and every claimed table exists or is a known family member", () => {
  const db = open();
  const sources = productionSources(db);
  const names = sources.map((source) => source.name);
  const realTables = new Set(
    db
      .all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")
      .map((row) => row.name),
  );

  expect(new Set(names).size).toBe(names.length);
  expect(
    sources.flatMap((source) => source.tables).filter((table) => !realTables.has(table)),
  ).toEqual([]);
});
