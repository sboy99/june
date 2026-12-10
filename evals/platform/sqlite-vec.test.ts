import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { existsSync } from "node:fs";

import * as sqliteVec from "sqlite-vec";

// macOS system SQLite forbids extension loading; use a Homebrew build when present.
const MACOS_SQLITE = [
  "/opt/homebrew/opt/sqlite/lib/libsqlite3.dylib",
  "/usr/local/opt/sqlite/lib/libsqlite3.dylib",
];

test("sqlite-vec loads and answers one KNN query on an in-memory table", () => {
  if (process.platform === "darwin") {
    const lib = MACOS_SQLITE.find((path) => existsSync(path));
    if (lib) Database.setCustomSQLite(lib);
  }
  const db = new Database(":memory:");
  sqliteVec.load(db);
  db.run("CREATE VIRTUAL TABLE smoke_vec USING vec0(embedding float[3])");
  const insert = db.prepare("INSERT INTO smoke_vec(rowid, embedding) VALUES (?, ?)");
  insert.run(1n, new Float32Array([1, 0, 0]));
  insert.run(2n, new Float32Array([0, 1, 0]));
  insert.run(3n, new Float32Array([0, 0, 1]));

  const rows = db
    .query("SELECT rowid FROM smoke_vec WHERE embedding MATCH ? AND k = 1")
    .all(new Float32Array([0.9, 0.1, 0])) as { rowid: number }[];

  expect(rows.map((row) => Number(row.rowid))).toEqual([1]);
});
