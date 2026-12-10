import type { Database } from "bun:sqlite";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";

/** How many snapshots stay in the snapshot directory. */
export const SNAPSHOTS_KEPT = 3;
export const SNAPSHOT_PREFIX = "june-before-";
export const SNAPSHOT_SUFFIX = ".db";

export interface MigrationRunnerOptions {
  readonly migrationsFolder: string;
  /** Undefined takes no snapshots (in-memory databases). */
  readonly snapshotDir: string | undefined;
  readonly keep?: number | undefined;
}

export interface MigrationResult {
  /** Path of the snapshot taken before this run, when one was needed. */
  readonly snapshot?: string;
}

interface JournalEntry {
  readonly when: number;
  readonly tag: string;
}

/**
 * Applies pending migrations. Before the first one it copies june.db with `VACUUM INTO`, only when
 * the database already holds applied migrations (a fresh one has nothing to lose), and keeps the
 * newest `keep` copies. A snapshot is named for the first migration it precedes, so names sort in
 * migration order and need no clock.
 */
export class MigrationRunner {
  constructor(
    private readonly sqlite: Database,
    private readonly orm: BunSQLiteDatabase<any>,
    private readonly options: MigrationRunnerOptions,
  ) {}

  public run(): MigrationResult {
    const first = this.firstPending();
    const { snapshotDir } = this.options;
    const snapshot = first && snapshotDir ? this.snapshot(snapshotDir, first.tag) : undefined;
    migrate(this.orm, { migrationsFolder: this.options.migrationsFolder });
    return snapshot ? { snapshot } : {};
  }

  /** The first journal entry newer than the last applied migration, or undefined for a fresh or current database. */
  private firstPending(): JournalEntry | undefined {
    const lastApplied = this.lastAppliedAt();
    if (lastApplied === undefined) return undefined;
    return this.journal().find((entry) => entry.when > lastApplied);
  }

  private lastAppliedAt(): number | undefined {
    const table = this.sqlite
      .query("SELECT 1 AS found FROM sqlite_master WHERE name = '__drizzle_migrations'")
      .get();
    if (!table) return undefined;
    const row = this.sqlite
      .query("SELECT max(created_at) AS at FROM __drizzle_migrations")
      .get() as { at: number | null };
    return row.at ?? undefined;
  }

  private journal(): readonly JournalEntry[] {
    const raw = readFileSync(join(this.options.migrationsFolder, "meta", "_journal.json"), "utf8");
    return (JSON.parse(raw) as { entries: JournalEntry[] }).entries;
  }

  private snapshot(snapshotDir: string, tag: string): string {
    mkdirSync(snapshotDir, { recursive: true });
    const path = join(snapshotDir, `${SNAPSHOT_PREFIX}${tag}${SNAPSHOT_SUFFIX}`);
    if (existsSync(path)) rmSync(path);
    this.sqlite.query("VACUUM INTO ?").run(path);
    this.prune(snapshotDir);
    return path;
  }

  private prune(snapshotDir: string): void {
    const { keep = SNAPSHOTS_KEPT } = this.options;
    const names = readdirSync(snapshotDir)
      .filter((name) => name.startsWith(SNAPSHOT_PREFIX) && name.endsWith(SNAPSHOT_SUFFIX))
      .sort();
    for (const name of names.slice(0, Math.max(0, names.length - keep)))
      rmSync(join(snapshotDir, name));
  }
}
