import {
  type AtomicOp,
  type EmbeddingVersion,
  embeddingVersionKey,
  type IMemoryRepository,
  type Memory,
  type MemoryKind,
  type MemoryOpRecord,
  type MemoryVector,
  type MemoryWithVector,
  parseEmbeddingVersion,
} from "@june/core";
import { and, desc, eq, gt, inArray, isNull, lte, or, type SQL, sql } from "drizzle-orm";

import type { JuneDb } from "./june-db.ts";
import { ftsAnyWordQuery } from "./memory-text.ts";
import {
  allVecTables,
  prepareVectors,
  vecTableExists,
  vecTableName,
  writeVector,
} from "./memory-vector-tables.ts";
import { kv, memories, memoryOps } from "./schema.ts";

const OPS_DELETE_KEY = "user_delete.memory_ops";
const ACTIVE_VERSION_KEY = "memory.active_embedding_version";
/** Same test as `isLive`, in SQL over the raw `memories m` alias. */
const LIVE_SQL = "m.superseded_by IS NULL AND (m.expires_at IS NULL OR m.expires_at > ?)";

function liveAt(now: string): SQL | undefined {
  return and(
    isNull(memories.supersededBy),
    or(isNull(memories.expiresAt), gt(memories.expiresAt, now)),
  );
}

/** Memories in SQLite: `memories`, the `memory_vec_<dim>` sqlite-vec tables and `memory_fts`, kept in step per transaction. */
export class SqliteMemoryRepository implements IMemoryRepository {
  constructor(private readonly db: JuneDb) {}

  public async insertWithVectors(
    memory: Memory,
    vectors: readonly MemoryVector[],
    atomic: AtomicOp = {},
  ): Promise<void> {
    prepareVectors(this.db, vectors);
    this.db.transaction(() => {
      this.db.orm.insert(memories).values(memory).run();
      this.db.run(
        "INSERT INTO memory_fts(rowid, content) VALUES (?, ?)",
        this.rowidOf(memory.id),
        memory.content,
      );
      for (const vector of this.writable(vectors, atomic.onlyWhileActive))
        writeVector(this.db, memory.id, vector);
      if (atomic.supersedes) {
        this.db.orm
          .update(memories)
          .set({ supersededBy: memory.id })
          .where(and(eq(memories.id, atomic.supersedes), eq(memories.userId, memory.userId)))
          .run();
      }
      if (atomic.op) this.db.orm.insert(memoryOps).values(atomic.op).run();
    });
  }

  public async findById(userId: string, memoryId: string): Promise<Memory | null> {
    const row = this.db.orm
      .select()
      .from(memories)
      .where(and(eq(memories.id, memoryId), eq(memories.userId, userId)))
      .get();
    return row ?? null;
  }

  public async markSuperseded(
    userId: string,
    memoryId: string,
    supersededBy: string,
  ): Promise<boolean> {
    const updated = this.db.orm
      .update(memories)
      .set({ supersededBy })
      .where(and(eq(memories.id, memoryId), eq(memories.userId, userId)))
      .returning({ id: memories.id })
      .all();
    return updated.length > 0;
  }

  public async markRecalled(
    userId: string,
    memoryIds: readonly string[],
    at: string,
  ): Promise<void> {
    if (memoryIds.length === 0) return;
    this.db.orm
      .update(memories)
      .set({ lastRecalledAt: at })
      .where(and(eq(memories.userId, userId), inArray(memories.id, [...memoryIds])))
      .run();
  }

  public async hardDelete(userId: string, memoryId: string, op?: MemoryOpRecord): Promise<boolean> {
    if (!(await this.findById(userId, memoryId))) return false;
    const tables = allVecTables(this.db);
    this.db.transaction(() => {
      for (const id of this.chainOf(userId, memoryId)) {
        this.db.run("DELETE FROM memory_fts WHERE rowid = ?", this.rowidOf(id));
        for (const table of tables) this.db.run(`DELETE FROM ${table} WHERE memory_id = ?`, id);
        this.db.orm
          .delete(memories)
          .where(and(eq(memories.id, id), eq(memories.userId, userId)))
          .run();
      }
      if (op) this.db.orm.insert(memoryOps).values(op).run();
    });
    return true;
  }

  public async vectorSearch(
    userId: string,
    vector: Float32Array,
    version: EmbeddingVersion,
    k: number,
    now: string,
  ): Promise<readonly Memory[]> {
    if (!vecTableExists(this.db, version.dim)) return [];
    const rows = this.db.all<{ id: string }>(
      `SELECT m.id FROM ${vecTableName(version.dim)} v JOIN memories m ON m.id = v.memory_id ` +
        `WHERE v.version = ? AND m.user_id = ? AND ${LIVE_SQL} ` +
        "ORDER BY vec_distance_cosine(v.embedding, ?), m.rowid LIMIT ?",
      embeddingVersionKey(version),
      userId,
      now,
      vector,
      k,
    );
    return this.loadInOrder(rows.map((row) => row.id));
  }

  public async keywordSearch(
    userId: string,
    text: string,
    k: number,
    now: string,
  ): Promise<readonly Memory[]> {
    const query = ftsAnyWordQuery(text);
    if (query === null) return [];
    const rows = this.db.all<{ id: string }>(
      "SELECT m.id FROM memory_fts f JOIN memories m ON m.rowid = f.rowid " +
        `WHERE memory_fts MATCH ? AND m.user_id = ? AND ${LIVE_SQL} ORDER BY f.rank, m.rowid LIMIT ?`,
      query,
      userId,
      now,
      k,
    );
    return this.loadInOrder(rows.map((row) => row.id));
  }

  public async listLive(
    userId: string,
    now: string,
    kind?: MemoryKind,
  ): Promise<readonly Memory[]> {
    return this.db.orm
      .select()
      .from(memories)
      .where(
        and(eq(memories.userId, userId), liveAt(now), kind ? eq(memories.kind, kind) : undefined),
      )
      .orderBy(desc(memories.createdAt), desc(sql`rowid`))
      .all();
  }

  public async listExpired(userId: string, now: string): Promise<readonly Memory[]> {
    return this.db.orm
      .select()
      .from(memories)
      .where(
        and(
          eq(memories.userId, userId),
          isNull(memories.supersededBy),
          lte(memories.expiresAt, now),
        ),
      )
      .orderBy(memories.expiresAt, sql`rowid`)
      .all();
  }

  public async listLiveWithVectors(
    userId: string,
    now: string,
    version: EmbeddingVersion,
  ): Promise<readonly MemoryWithVector[]> {
    if (!vecTableExists(this.db, version.dim)) return [];
    const rows = this.db.all<{ id: string; embedding: Uint8Array }>(
      `SELECT m.id AS id, v.embedding AS embedding FROM ${vecTableName(version.dim)} v JOIN memories m ON m.id = v.memory_id ` +
        `WHERE v.version = ? AND m.user_id = ? AND ${LIVE_SQL} ORDER BY m.rowid`,
      embeddingVersionKey(version),
      userId,
      now,
    );
    const byId = new Map(this.loadInOrder(rows.map((row) => row.id)).map((m) => [m.id, m]));
    return rows.flatMap((row) => {
      const memory = byId.get(row.id);
      if (!memory) return [];
      const bytes = new Uint8Array(row.embedding);
      return [{ memory, embedding: new Float32Array(bytes.buffer, 0, version.dim) }];
    });
  }

  public async listMissingVectors(
    version: EmbeddingVersion,
    limit: number,
  ): Promise<readonly Memory[]> {
    const covered = vecTableExists(this.db, version.dim)
      ? `AND m.id NOT IN (SELECT memory_id FROM ${vecTableName(version.dim)} WHERE version = ?)`
      : "";
    const params = covered ? [embeddingVersionKey(version), limit] : [limit];
    const rows = this.db.all<{ id: string }>(
      `SELECT m.id FROM memories m WHERE m.superseded_by IS NULL ${covered} ORDER BY m.rowid LIMIT ?`,
      ...params,
    );
    return this.loadInOrder(rows.map((row) => row.id));
  }

  public async putVector(userId: string, memoryId: string, vector: MemoryVector): Promise<boolean> {
    return this.writeOwnedVector(userId, memoryId, vector);
  }

  public async putActiveVector(
    userId: string,
    memoryId: string,
    vector: MemoryVector,
  ): Promise<boolean> {
    return this.writeOwnedVector(userId, memoryId, vector, vector.version);
  }

  /** Writes one vector of the user's Memory if `writable` allows it, checked in the same transaction. */
  private async writeOwnedVector(
    userId: string,
    memoryId: string,
    vector: MemoryVector,
    guarded?: EmbeddingVersion,
  ): Promise<boolean> {
    prepareVectors(this.db, [vector]);
    if (!(await this.findById(userId, memoryId))) return false;
    return this.db.transaction(() => {
      const allowed = this.writable([vector], guarded);
      for (const each of allowed) writeVector(this.db, memoryId, each);
      return allowed.length > 0;
    });
  }

  public async deleteVectorsExcept(keep: EmbeddingVersion): Promise<void> {
    const keepKey = embeddingVersionKey(keep);
    for (const table of allVecTables(this.db))
      this.db.run(`DELETE FROM ${table} WHERE version != ?`, keepKey);
  }

  public async getActiveVersion(): Promise<EmbeddingVersion | null> {
    const key = this.activeKey();
    return key === null ? null : parseEmbeddingVersion(key);
  }

  private activeKey(): string | null {
    const row = this.db.orm.select().from(kv).where(eq(kv.key, ACTIVE_VERSION_KEY)).get();
    return row?.value ?? null;
  }

  /** `vectors`, without the one of `guarded` when that version is no longer the active one. */
  private writable(
    vectors: readonly MemoryVector[],
    guarded: EmbeddingVersion | undefined,
  ): readonly MemoryVector[] {
    if (!guarded) return vectors;
    const key = embeddingVersionKey(guarded);
    if (this.activeKey() === key) return vectors;
    return vectors.filter((v) => embeddingVersionKey(v.version) !== key);
  }

  public async setActiveVersion(version: EmbeddingVersion): Promise<void> {
    const value = embeddingVersionKey(version);
    this.db.orm
      .insert(kv)
      .values({ key: ACTIVE_VERSION_KEY, value })
      .onConflictDoUpdate({ target: kv.key, set: { value } })
      .run();
  }

  public async appendOp(record: MemoryOpRecord): Promise<void> {
    this.db.orm.insert(memoryOps).values(record).run();
  }

  public async listOpsByTrace(userId: string, traceId: string): Promise<readonly MemoryOpRecord[]> {
    return this.db.orm
      .select()
      .from(memoryOps)
      .where(and(eq(memoryOps.userId, userId), eq(memoryOps.traceId, traceId)))
      .orderBy(sql`rowid`)
      .all();
  }

  public async listAll(userId: string): Promise<readonly Memory[]> {
    return this.db.orm
      .select()
      .from(memories)
      .where(eq(memories.userId, userId))
      .orderBy(sql`rowid`)
      .all();
  }

  public async listOps(userId: string): Promise<readonly MemoryOpRecord[]> {
    return this.db.orm
      .select()
      .from(memoryOps)
      .where(eq(memoryOps.userId, userId))
      .orderBy(sql`rowid`)
      .all();
  }

  public async deleteOps(userId: string): Promise<number> {
    return this.db.transaction(() => {
      // The memory_ops trigger lets a delete through only while this key names the row's user.
      this.db.orm
        .insert(kv)
        .values({ key: OPS_DELETE_KEY, value: userId })
        .onConflictDoUpdate({ target: kv.key, set: { value: userId } })
        .run();
      try {
        return this.db.orm
          .delete(memoryOps)
          .where(eq(memoryOps.userId, userId))
          .returning({ id: memoryOps.id })
          .all().length;
      } finally {
        this.db.orm.delete(kv).where(eq(kv.key, OPS_DELETE_KEY)).run();
      }
    });
  }

  /** The Memory and everything it superseded, transitively (rows whose `superseded_by` leads to it). */
  private chainOf(userId: string, memoryId: string): readonly string[] {
    return this.db
      .all<{ id: string }>(
        "WITH RECURSIVE chain(id) AS (SELECT id FROM memories WHERE id = ? AND user_id = ? " +
          "UNION SELECT m.id FROM memories m JOIN chain c ON m.superseded_by = c.id WHERE m.user_id = ?) SELECT id FROM chain",
        memoryId,
        userId,
        userId,
      )
      .map((row) => row.id);
  }

  private rowidOf(memoryId: string): number {
    const [row] = this.db.all<{ rowid: number }>(
      "SELECT rowid FROM memories WHERE id = ?",
      memoryId,
    );
    if (!row) throw new Error(`memory ${memoryId} not found`);
    return row.rowid;
  }

  private loadInOrder(ids: readonly string[]): readonly Memory[] {
    if (ids.length === 0) return [];
    const rows = this.db.orm
      .select()
      .from(memories)
      .where(inArray(memories.id, [...ids]))
      .all();
    const byId = new Map(rows.map((row) => [row.id, row]));
    return ids.flatMap((id) => byId.get(id) ?? []);
  }
}
