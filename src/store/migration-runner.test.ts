import { Database } from "bun:sqlite";
import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { drizzle } from "drizzle-orm/bun-sqlite";

import { MigrationRunner } from "./migration-runner.ts";

const dirs: string[] = [];
const open: Database[] = [];

afterEach(() => {
  for (const db of open.splice(0)) db.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A migrations folder holding the given tags, each creating one table named after its tag. */
function migrationsFolder(tags: readonly string[]): string {
  const dir = mkdtempSync(join(tmpdir(), "june-mig-"));
  dirs.push(dir);
  mkdirSync(join(dir, "meta"));
  const entries = tags.map((tag, idx) => ({
    idx,
    version: "6",
    when: 1_000 + idx,
    tag,
    breakpoints: true,
  }));
  writeFileSync(
    join(dir, "meta", "_journal.json"),
    JSON.stringify({ version: "7", dialect: "sqlite", entries }),
  );
  for (const tag of tags)
    writeFileSync(join(dir, `${tag}.sql`), `CREATE TABLE t_${tag.slice(5)} (id integer);`);
  return dir;
}

function setup(): {
  snapshotDir: string;
  run: (folder: string) => ReturnType<MigrationRunner["run"]>;
} {
  const root = mkdtempSync(join(tmpdir(), "june-snap-"));
  dirs.push(root);
  const sqlite = new Database(join(root, "june.db"), { create: true, strict: true });
  open.push(sqlite);
  const snapshotDir = join(root, "snapshots");
  const run = (folder: string) =>
    new MigrationRunner(sqlite, drizzle(sqlite), { migrationsFolder: folder, snapshotDir }).run();
  return { snapshotDir, run };
}

const snapshots = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir).sort() : []);

test("a fresh database is migrated without a snapshot", () => {
  const { snapshotDir, run } = setup();

  const result = run(migrationsFolder(["0000_a", "0001_b"]));

  expect(result.snapshot).toBeUndefined();
  expect(snapshots(snapshotDir)).toEqual([]);
});

test("a database with nothing pending takes no snapshot", () => {
  const { snapshotDir, run } = setup();
  const folder = migrationsFolder(["0000_a"]);
  run(folder);

  const result = run(folder);

  expect(result.snapshot).toBeUndefined();
  expect(snapshots(snapshotDir)).toEqual([]);
});

test("a pending migration is preceded by a snapshot that still holds the old schema", () => {
  const { snapshotDir, run } = setup();
  run(migrationsFolder(["0000_a"]));

  const result = run(migrationsFolder(["0000_a", "0001_b"]));

  expect(snapshots(snapshotDir)).toEqual(["june-before-0001_b.db"]);
  expect(result.snapshot).toBe(join(snapshotDir, "june-before-0001_b.db"));
  const copy = new Database(result.snapshot!, { readonly: true });
  open.push(copy);
  const tables = copy.query("SELECT name FROM sqlite_master WHERE name LIKE 't_%'").all();
  expect(tables).toEqual([{ name: "t_a" }]);
});

test("only the newest 3 snapshots are kept", () => {
  const { snapshotDir, run } = setup();
  const tags = ["0000_a"];
  run(migrationsFolder(tags));
  for (const tag of ["0001_b", "0002_c", "0003_d", "0004_e"]) {
    tags.push(tag);
    run(migrationsFolder(tags));
  }

  expect(snapshots(snapshotDir)).toEqual([
    "june-before-0002_c.db",
    "june-before-0003_d.db",
    "june-before-0004_e.db",
  ]);
});
