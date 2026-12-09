/**
 * One repository family's share of a user's data. `UserDataService` exports and deletes through
 * these, and an Eval fails when a table with a `user_id` column is claimed by none (ADR-0010).
 */
export interface IUserDataSource {
  /** Key of this source in the export, and in the delete report. */
  readonly name: string;
  /** Every table this source holds user rows in. Tables without a `user_id` column may be claimed too (`jobs`, `users`). */
  readonly tables: readonly string[];
  /** The user's rows as plain JSON. Embeddings are never included. */
  export(userId: string): Promise<unknown>;
  /** Removes the user's rows and returns how many. Runs inside the delete's one transaction. */
  delete(userId: string): Promise<number>;
}

/** Runs `fn` as one atomic unit: if it throws, everything it wrote is undone and the error is rethrown. */
export interface IUnitOfWork {
  run<T>(fn: () => Promise<T>): Promise<T>;
}

/** The one narrow exception to the append-only audit log (ADR-0010). */
export interface IAuditTombstoner {
  /**
   * Replaces the `user_id` of every audit row of the user with a one-way keyed hash and changes
   * nothing else. The same user always gets the same tombstone. Returns it and how many rows moved.
   */
  tombstoneUser(userId: string): Promise<{ readonly tombstone: string; readonly rows: number }>;
}

/** Everything one user's export holds: one key per source. */
export interface UserDataExport {
  readonly userId: string;
  readonly exportedAt: string;
  readonly sources: Readonly<Record<string, unknown>>;
}

/** What a delete removed, per source, and the tombstone the user's audit rows now carry. */
export interface UserDeleteReport {
  readonly counts: Readonly<Record<string, number>>;
  readonly auditRowsTombstoned: number;
  readonly tombstone: string;
}

/** Audit action of the one row a delete leaves behind. */
export const USER_DELETED_ACTION = "user.deleted";
