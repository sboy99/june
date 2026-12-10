import type {
  IApiTokenRepository,
  IdempotencyClaim,
  IIdempotencyStore,
  NewApiToken,
} from "@june/core";

interface Entry {
  readonly sessionId: string;
  readonly turnId: string | null;
  readonly createdAt: number;
}

/** In-memory `IIdempotencyStore` with the same contract as the SQLite one (modules may not import `@june/store`). */
export class FakeIdempotencyStore implements IIdempotencyStore {
  private entries = new Map<string, Entry>();

  public async claim(
    userId: string,
    key: string,
    sessionId: string,
    nowMs: number,
    ttlMs: number,
  ): Promise<IdempotencyClaim> {
    const id = `${userId}\u0000${key}`;
    const existing = this.entries.get(id);
    if (existing && existing.createdAt > nowMs - ttlMs) {
      return existing.turnId
        ? { status: "completed", sessionId: existing.sessionId, turnId: existing.turnId }
        : { status: "running" };
    }
    this.entries.set(id, { sessionId, turnId: null, createdAt: nowMs });
    return { status: "claimed" };
  }

  public async complete(userId: string, key: string, turnId: string): Promise<void> {
    const id = `${userId}\u0000${key}`;
    const existing = this.entries.get(id);
    if (existing) this.entries.set(id, { ...existing, turnId });
  }

  public async release(userId: string, key: string): Promise<void> {
    this.entries.delete(`${userId}\u0000${key}`);
  }

  public async prune(createdBeforeMs: number): Promise<number> {
    const stale = [...this.entries].filter(([, entry]) => entry.createdAt < createdBeforeMs);
    for (const [id] of stale) this.entries.delete(id);
    return stale.length;
  }
}

/** In-memory `IApiTokenRepository`; `stored` exposes every row so a test can check only hashes are kept. */
export class FakeApiTokenRepository implements IApiTokenRepository {
  readonly stored: (NewApiToken & { revokedAt?: string })[] = [];

  public async insert(token: NewApiToken): Promise<void> {
    this.stored.push(token);
  }

  public async revoke(id: string, revokedAt: string): Promise<boolean> {
    const index = this.stored.findIndex((t) => t.id === id && !t.revokedAt);
    const row = this.stored[index];
    if (!row) return false;
    this.stored[index] = { ...row, revokedAt };
    return true;
  }

  public async findActiveByHash(tokenHash: string): Promise<{ id: string; userId: string } | null> {
    const row = this.stored.find((t) => t.tokenHash === tokenHash && !t.revokedAt);
    return row ? { id: row.id, userId: row.userId } : null;
  }

  public async countActive(): Promise<number> {
    return this.stored.filter((t) => !t.revokedAt).length;
  }
}
