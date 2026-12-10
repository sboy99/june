import type {
  IApiTokenRepository,
  IdempotencyClaim,
  IIdempotencyStore,
  NewApiToken,
} from "@june/core";
import { and, count, eq, isNull, lt } from "drizzle-orm";

import type { JuneDb } from "./june-db.ts";
import { apiTokens, idempotencyKeys } from "./schema.ts";

/** Idempotency keys over the `idempotency_keys` table. */
export class SqliteIdempotencyStore implements IIdempotencyStore {
  constructor(private readonly db: JuneDb) {}

  public async claim(
    userId: string,
    key: string,
    sessionId: string,
    nowMs: number,
    ttlMs: number,
  ): Promise<IdempotencyClaim> {
    return this.db.transaction((): IdempotencyClaim => {
      const { orm } = this.db;
      const mine = and(eq(idempotencyKeys.userId, userId), eq(idempotencyKeys.key, key));
      orm
        .delete(idempotencyKeys)
        .where(and(mine, lt(idempotencyKeys.createdAt, nowMs - ttlMs + 1)))
        .run();
      const inserted = orm
        .insert(idempotencyKeys)
        .values({ userId, key, sessionId, turnId: null, createdAt: nowMs })
        .onConflictDoNothing()
        .returning({ key: idempotencyKeys.key })
        .all();
      if (inserted.length > 0) return { status: "claimed" };
      const row = orm.select().from(idempotencyKeys).where(mine).get();
      if (row?.turnId) return { status: "completed", sessionId: row.sessionId, turnId: row.turnId };
      return { status: "running" };
    });
  }

  public async complete(userId: string, key: string, turnId: string): Promise<void> {
    this.db.orm
      .update(idempotencyKeys)
      .set({ turnId })
      .where(and(eq(idempotencyKeys.userId, userId), eq(idempotencyKeys.key, key)))
      .run();
  }

  public async release(userId: string, key: string): Promise<void> {
    this.db.orm
      .delete(idempotencyKeys)
      .where(and(eq(idempotencyKeys.userId, userId), eq(idempotencyKeys.key, key)))
      .run();
  }

  public async prune(createdBeforeMs: number): Promise<number> {
    const deleted = this.db.orm
      .delete(idempotencyKeys)
      .where(lt(idempotencyKeys.createdAt, createdBeforeMs))
      .returning({ key: idempotencyKeys.key })
      .all();
    return deleted.length;
  }
}

/** API tokens over the `api_tokens` table. */
export class SqliteApiTokenRepository implements IApiTokenRepository {
  constructor(private readonly db: JuneDb) {}

  public async insert(token: NewApiToken): Promise<void> {
    this.db.orm.insert(apiTokens).values(token).run();
  }

  public async revoke(id: string, revokedAt: string): Promise<boolean> {
    const revoked = this.db.orm
      .update(apiTokens)
      .set({ revokedAt })
      .where(and(eq(apiTokens.id, id), isNull(apiTokens.revokedAt)))
      .returning({ id: apiTokens.id })
      .all();
    return revoked.length > 0;
  }

  public async findActiveByHash(tokenHash: string): Promise<{ id: string; userId: string } | null> {
    const row = this.db.orm
      .select({ id: apiTokens.id, userId: apiTokens.userId })
      .from(apiTokens)
      .where(and(eq(apiTokens.tokenHash, tokenHash), isNull(apiTokens.revokedAt)))
      .get();
    return row ?? null;
  }

  public async countActive(): Promise<number> {
    const row = this.db.orm
      .select({ n: count() })
      .from(apiTokens)
      .where(isNull(apiTokens.revokedAt))
      .get();
    return row?.n ?? 0;
  }
}
