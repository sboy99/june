import { afterEach, expect, test } from "bun:test";

import { JuneDb } from "./june-db.ts";
import { SqliteUnitOfWork } from "./sqlite-unit-of-work.ts";

const dbs: JuneDb[] = [];
afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
});

function open(): JuneDb {
  const db = JuneDb.open(":memory:");
  dbs.push(db);
  return db;
}

const kvKeys = (db: JuneDb): string[] => db.rows("kv").map((row) => String(row.key));
const putKv = (db: JuneDb, key: string): void =>
  db.run("INSERT INTO kv(key, value) VALUES (?, 'v')", key);

test("everything written across awaits commits together, including inner store transactions", async () => {
  const db = open();

  const result = await new SqliteUnitOfWork(db).run(async () => {
    putKv(db, "a");
    await Promise.resolve();
    db.transaction(() => putKv(db, "b"));
    return "done";
  });

  expect(result).toBe("done");
  expect(kvKeys(db)).toEqual(["a", "b"]);
});

test("a failure after some writes undoes all of them and rethrows", async () => {
  const db = open();

  await expect(
    new SqliteUnitOfWork(db).run(async () => {
      putKv(db, "a");
      await Promise.resolve();
      db.transaction(() => putKv(db, "b"));
      throw new Error("source failed");
    }),
  ).rejects.toThrow("source failed");

  expect(kvKeys(db)).toEqual([]);
  await new SqliteUnitOfWork(db).run(async () => putKv(db, "c"));
  expect(kvKeys(db)).toEqual(["c"]);
});
