import { afterEach, expect, test } from "bun:test";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { JuneDb, latestSnapshot, restoreSnapshot, SqliteUserRepository } from "@june/store";

const REAL_MIGRATIONS = join(import.meta.dir, "../../src/store/migrations");
const dirs: string[] = [];
const dbs: JuneDb[] = [];

afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const tempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "june-snapshot-eval-"));
  dirs.push(dir);
  return dir;
};

/** The real migrations minus the newest, so the real folder has exactly one migration pending. */
function folderWithoutNewest(): string {
  const dir = tempDir();
  cpSync(REAL_MIGRATIONS, dir, { recursive: true });
  const journalPath = join(dir, "meta", "_journal.json");
  const journal = JSON.parse(readFileSync(journalPath, "utf8")) as { entries: unknown[] };
  writeFileSync(journalPath, JSON.stringify({ ...journal, entries: journal.entries.slice(0, -1) }));
  return dir;
}

/** Hard Eval (spec exit criterion 7): a migration snapshot restores into a new file and opens cleanly. */
test("the newest snapshot restores into a temp file that opens, passes integrity_check and holds the data", async () => {
  // Arrange: a database one migration behind, with a row in it.
  const root = tempDir();
  const dbPath = join(root, "june.db");
  const snapshotDir = join(root, "snapshots");
  const old = JuneDb.open(dbPath, { migrationsFolder: folderWithoutNewest(), snapshotDir });
  await new SqliteUserRepository(old).upsert("local", "2026-01-01T00:00:00.000Z");
  old.close();

  // Act: opening with the real migrations snapshots first, then migrates.
  const current = JuneDb.open(dbPath, { snapshotDir });
  dbs.push(current);
  const newest = latestSnapshot(snapshotDir);
  const restoredPath = join(tempDir(), "restored.db");
  restoreSnapshot(newest!, restoredPath);
  const restored = JuneDb.open(restoredPath, { snapshotDir: join(tempDir(), "snapshots") });
  dbs.push(restored);

  // Assert
  expect(readdirSync(snapshotDir)).toHaveLength(1);
  expect(restored.pragma("integrity_check")).toBe("ok");
  expect(restored.vecVersion()).toMatch(/^v\d/);
  expect(restored.rows("users").map((row) => row.id)).toEqual(["local"]);
});

test("restore refuses to overwrite an existing file", () => {
  const root = tempDir();
  const target = join(root, "june.db");
  writeFileSync(target, "keep me");
  mkdirSync(join(root, "snapshots"));
  writeFileSync(join(root, "snapshots", "june-before-0001_x.db"), "x");

  expect(() => restoreSnapshot(join(root, "snapshots", "june-before-0001_x.db"), target)).toThrow(
    /exists/,
  );
  expect(existsSync(target)).toBe(true);
});
