import type { ILockStore } from "@june/core";
import { and, eq } from "drizzle-orm";

import type { JuneDb } from "./june-db.ts";
import { locks } from "./schema.ts";

/** Lease locks over the `locks` table. Acquire is one immediate transaction. */
export class SqliteLockStore implements ILockStore {
  constructor(private readonly db: JuneDb) {}

  public async tryAcquire(
    name: string,
    owner: string,
    now: number,
    leaseUntil: number,
  ): Promise<boolean> {
    return this.db.orm.transaction(
      (tx) => {
        const current = tx.select().from(locks).where(eq(locks.name, name)).get();
        if (!current) {
          tx.insert(locks).values({ name, owner, leaseUntil }).run();
          return true;
        }
        if (current.owner !== owner && current.leaseUntil > now) return false;
        tx.update(locks).set({ owner, leaseUntil }).where(eq(locks.name, name)).run();
        return true;
      },
      { behavior: "immediate" },
    );
  }

  public async release(name: string, owner: string): Promise<void> {
    this.db.orm
      .delete(locks)
      .where(and(eq(locks.name, name), eq(locks.owner, owner)))
      .run();
  }
}
