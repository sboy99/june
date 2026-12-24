import { Database, type SQLQueryBindings } from "bun:sqlite";
import { existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

import { type BunSQLiteDatabase, drizzle } from "drizzle-orm/bun-sqlite";
import * as sqliteVec from "sqlite-vec";

import { MigrationRunner } from "./migration-runner.ts";
import * as schema from "./schema.ts";

const MIGRATIONS_FOLDER = `${import.meta.dir}/migrations`;
/** Homebrew SQLite builds that allow loadable extensions (Apple's does not). */
const MACOS_SQLITE_PATHS = [
  "/opt/homebrew/opt/sqlite/lib/libsqlite3.dylib",
  "/usr/local/opt/sqlite/lib/libsqlite3.dylib",
];
const IDENTIFIER = /^[a-z_][a-z0-9_]*$/;

export interface JuneDbOptions {
  /** Defaults to the migrations shipped with the store. */
  readonly migrationsFolder?: string;
  /** Where pre-migration snapshots go. Defaults to `snapshots/` beside the database; `:memory:` takes none. */
  readonly snapshotDir?: string;
}

let customSqliteConfigured = false;

function useExtensionCapableSqlite(): void {
  if (customSqliteConfigured || process.platform !== "darwin") return;
  const path = process.env.SQLITE_LIB_PATH ?? MACOS_SQLITE_PATHS.find(existsSync);
  if (!path) {
    throw new Error(
      "sqlite-vec needs a SQLite that can load extensions on macOS: run `brew install sqlite` or set SQLITE_LIB_PATH",
    );
  }
  Database.setCustomSQLite(path);
  customSqliteConfigured = true;
}

/** The single SQLite store (ADR-0001). Only `src/store` touches SQL. */
export class JuneDb {
  readonly orm: BunSQLiteDatabase<typeof schema>;

  private constructor(private readonly sqlite: Database) {
    this.orm = drizzle(sqlite, { schema });
  }

  public static open(path: string, options: JuneDbOptions = {}): JuneDb {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    useExtensionCapableSqlite();
    const sqlite = new Database(path, { create: true, strict: true });
    try {
      sqlite.run("PRAGMA journal_mode = WAL");
      sqlite.run("PRAGMA foreign_keys = ON");
      sqlite.run("PRAGMA busy_timeout = 5000");
      sqliteVec.load(sqlite);
      const db = new JuneDb(sqlite);
      const snapshotDir =
        options.snapshotDir ?? (path === ":memory:" ? undefined : join(dirname(path), "snapshots"));
      new MigrationRunner(sqlite, db.orm, {
        migrationsFolder: options.migrationsFolder ?? MIGRATIONS_FOLDER,
        snapshotDir,
      }).run();
      return db;
    } catch (error) {
      sqlite.close();
      throw error;
    }
  }

  public close(): void {
    this.sqlite.close();
  }

  /** Throws unless the database is open and answering. */
  public ping(): void {
    this.sqlite.query("SELECT 1").get();
  }

  /** Folds the WAL into the main file and truncates it. Call before `close` on shutdown. */
  public checkpoint(): void {
    this.sqlite.run("PRAGMA wal_checkpoint(TRUNCATE)");
  }

  public exec(sql: string): void {
    this.sqlite.run(sql);
  }

  /**
   * Runs `fn` in one SQLite transaction; Drizzle and raw statements inside it share it. It takes the
   * write lock at `BEGIN`: a deferred one that reads first fails with SQLITE_BUSY, without waiting
   * out `busy_timeout`, when another process writes before its own first write.
   */
  public transaction<T>(fn: () => T): T {
    return this.sqlite.transaction(fn).immediate();
  }

  /** Raw parameterised statement, for SQL Drizzle cannot express (FTS5, sqlite-vec). Store-internal. */
  public run(sql: string, ...params: SQLQueryBindings[]): void {
    this.sqlite.query(sql).run(...params);
  }

  /** Raw parameterised query, for SQL Drizzle cannot express (FTS5, sqlite-vec). Store-internal. */
  public all<T>(sql: string, ...params: SQLQueryBindings[]): T[] {
    return this.sqlite.query(sql).all(...params) as T[];
  }

  public pragma(name: string): unknown {
    if (!IDENTIFIER.test(name)) throw new Error(`invalid pragma name: ${name}`);
    const row = this.sqlite.query(`PRAGMA ${name}`).get() as Record<string, unknown> | null;
    return row ? Object.values(row)[0] : undefined;
  }

  public vecVersion(): string {
    const row = this.sqlite.query("SELECT vec_version() AS v").get() as { v: string };
    return row.v;
  }

  public columns(table: string): string[] {
    if (!IDENTIFIER.test(table)) throw new Error(`invalid table name: ${table}`);
    const rows = this.sqlite.query(`PRAGMA table_info(${table})`).all() as { name: string }[];
    return rows.map((row) => row.name);
  }

  public rows(table: string): Record<string, unknown>[] {
    if (!IDENTIFIER.test(table)) throw new Error(`invalid table name: ${table}`);
    return this.sqlite.query(`SELECT * FROM ${table} ORDER BY rowid`).all() as Record<
      string,
      unknown
    >[];
  }
}
