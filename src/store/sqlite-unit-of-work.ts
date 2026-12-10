import type { IUnitOfWork } from "@june/core";

import type { JuneDb } from "./june-db.ts";

/**
 * One SQLite transaction around an async function. SQLite has one connection per process, so every
 * statement issued between the awaits joins it, including the store's own inner transactions (they
 * become savepoints). Used by user delete, a rare and brief operation.
 */
export class SqliteUnitOfWork implements IUnitOfWork {
  constructor(private readonly db: JuneDb) {}

  public async run<T>(fn: () => Promise<T>): Promise<T> {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = await fn();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
}
