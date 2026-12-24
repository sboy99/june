import {
  type AtomicOp,
  cosineSimilarity,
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

import { assertVectorDim, isLive, keywordTokens } from "./memory-text.ts";

interface StoredVector {
  readonly memoryId: string;
  readonly versionKey: string;
  readonly embedding: Float32Array;
}

/** In-memory fake of the memory repository, for unit tests and hard Evals. Same contract as the SQLite one. */
export class InMemoryMemoryRepository implements IMemoryRepository {
  private memories: readonly Memory[] = [];
  private vectors: readonly StoredVector[] = [];
  private ops: readonly MemoryOpRecord[] = [];
  private activeVersion: string | null = null;

  public async insertWithVectors(
    memory: Memory,
    vectors: readonly MemoryVector[],
    atomic: AtomicOp = {},
  ): Promise<void> {
    for (const vector of vectors) assertVectorDim(vector.embedding, vector.version.dim);
    if (!memory.userId) throw new Error("memory needs a user_id");
    if (this.memories.some((m) => m.id === memory.id))
      throw new Error(`memory ${memory.id} already exists`);
    if (atomic.op) this.assertOpFree(atomic.op);
    this.memories = [...this.memories, memory];
    for (const vector of this.writable(vectors, atomic.onlyWhileActive))
      this.storeVector(memory.id, vector);
    if (atomic.supersedes) await this.markSuperseded(memory.userId, atomic.supersedes, memory.id);
    if (atomic.op) await this.appendOp(atomic.op);
  }

  public async findById(userId: string, memoryId: string): Promise<Memory | null> {
    return this.owned(userId, memoryId) ?? null;
  }

  public async markSuperseded(
    userId: string,
    memoryId: string,
    supersededBy: string,
  ): Promise<boolean> {
    const target = this.owned(userId, memoryId);
    if (!target) return false;
    this.memories = this.memories.map((m) => (m === target ? { ...m, supersededBy } : m));
    return true;
  }

  public async markRecalled(
    userId: string,
    memoryIds: readonly string[],
    at: string,
  ): Promise<void> {
    this.memories = this.memories.map((m) =>
      m.userId === userId && memoryIds.includes(m.id) ? { ...m, lastRecalledAt: at } : m,
    );
  }

  public async hardDelete(userId: string, memoryId: string, op?: MemoryOpRecord): Promise<boolean> {
    const target = this.owned(userId, memoryId);
    if (!target) return false;
    if (op) this.assertOpFree(op);
    const doomed = this.chainOf(userId, memoryId);
    this.memories = this.memories.filter((m) => !doomed.has(m.id));
    this.vectors = this.vectors.filter((v) => !doomed.has(v.memoryId));
    if (op) await this.appendOp(op);
    return true;
  }

  public async vectorSearch(
    userId: string,
    vector: Float32Array,
    version: EmbeddingVersion,
    k: number,
    now: string,
  ): Promise<readonly Memory[]> {
    const key = embeddingVersionKey(version);
    const live = this.liveOf(userId, now);
    return this.vectors
      .filter((v) => v.versionKey === key)
      .flatMap((v) => {
        const memory = live.find((m) => m.id === v.memoryId);
        return memory ? [{ memory, distance: 1 - cosineSimilarity(v.embedding, vector) }] : [];
      })
      .sort((a, b) => a.distance - b.distance)
      .slice(0, k)
      .map((hit) => hit.memory);
  }

  public async keywordSearch(
    userId: string,
    text: string,
    k: number,
    now: string,
  ): Promise<readonly Memory[]> {
    const wanted = keywordTokens(text);
    return this.liveOf(userId, now)
      .map((memory) => {
        const words = new Set(keywordTokens(memory.content));
        return { memory, matches: wanted.filter((w) => words.has(w)).length };
      })
      .filter((hit) => hit.matches > 0)
      .sort((a, b) => b.matches - a.matches)
      .slice(0, k)
      .map((hit) => hit.memory);
  }

  public async listLive(
    userId: string,
    now: string,
    kind?: MemoryKind,
  ): Promise<readonly Memory[]> {
    return [...this.liveOf(userId, now)]
      .reverse()
      .filter((m) => kind === undefined || m.kind === kind)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  public async listExpired(userId: string, now: string): Promise<readonly Memory[]> {
    return this.memories
      .filter(
        (m) =>
          m.userId === userId &&
          m.supersededBy === null &&
          m.expiresAt !== null &&
          m.expiresAt <= now,
      )
      .sort((a, b) => a.expiresAt!.localeCompare(b.expiresAt!));
  }

  public async listLiveWithVectors(
    userId: string,
    now: string,
    version: EmbeddingVersion,
  ): Promise<readonly MemoryWithVector[]> {
    const key = embeddingVersionKey(version);
    return this.liveOf(userId, now).flatMap((memory) => {
      const stored = this.vectors.find((v) => v.memoryId === memory.id && v.versionKey === key);
      return stored ? [{ memory, embedding: new Float32Array(stored.embedding) }] : [];
    });
  }

  public async listMissingVectors(
    version: EmbeddingVersion,
    limit: number,
  ): Promise<readonly Memory[]> {
    const key = embeddingVersionKey(version);
    return this.memories
      .filter((m) => m.supersededBy === null)
      .filter((m) => !this.vectors.some((v) => v.memoryId === m.id && v.versionKey === key))
      .slice(0, limit);
  }

  public async putVector(userId: string, memoryId: string, vector: MemoryVector): Promise<boolean> {
    assertVectorDim(vector.embedding, vector.version.dim);
    if (!this.owned(userId, memoryId)) return false;
    this.storeVector(memoryId, vector);
    return true;
  }

  public async putActiveVector(
    userId: string,
    memoryId: string,
    vector: MemoryVector,
  ): Promise<boolean> {
    if (this.activeVersion !== embeddingVersionKey(vector.version)) return false;
    return this.putVector(userId, memoryId, vector);
  }

  public async deleteVectorsExcept(keep: EmbeddingVersion): Promise<void> {
    const key = embeddingVersionKey(keep);
    this.vectors = this.vectors.filter((v) => v.versionKey === key);
  }

  public async getActiveVersion(): Promise<EmbeddingVersion | null> {
    return this.activeVersion === null ? null : parseEmbeddingVersion(this.activeVersion);
  }

  public async setActiveVersion(version: EmbeddingVersion): Promise<void> {
    this.activeVersion = embeddingVersionKey(version);
  }

  public async appendOp(record: MemoryOpRecord): Promise<void> {
    if (!record.userId) throw new Error("memory op needs a user_id");
    this.assertOpFree(record);
    this.ops = [...this.ops, record];
  }

  public async listAll(userId: string): Promise<readonly Memory[]> {
    return this.memories.filter((m) => m.userId === userId);
  }

  public async listOps(userId: string): Promise<readonly MemoryOpRecord[]> {
    return this.ops.filter((op) => op.userId === userId);
  }

  public async deleteOps(userId: string): Promise<number> {
    const removed = this.ops.filter((op) => op.userId === userId).length;
    this.ops = this.ops.filter((op) => op.userId !== userId);
    return removed;
  }

  public async listOpsByTrace(userId: string, traceId: string): Promise<readonly MemoryOpRecord[]> {
    return this.ops.filter((op) => op.userId === userId && op.traceId === traceId);
  }

  private assertOpFree(record: MemoryOpRecord): void {
    const taken = this.ops.some(
      (o) =>
        o.id === record.id ||
        (record.opKey !== null && o.userId === record.userId && o.opKey === record.opKey),
    );
    if (taken) throw new Error(`memory op ${record.id} already recorded`);
  }

  /** The Memory and everything that superseded-by leads to it, transitively. */
  private chainOf(userId: string, memoryId: string): ReadonlySet<string> {
    const chain = new Set([memoryId]);
    for (let grew = true; grew;) {
      const before = chain.size;
      for (const m of this.memories)
        if (m.userId === userId && m.supersededBy !== null && chain.has(m.supersededBy))
          chain.add(m.id);
      grew = chain.size > before;
    }
    return chain;
  }

  private owned(userId: string, memoryId: string): Memory | undefined {
    return this.memories.find((m) => m.id === memoryId && m.userId === userId);
  }

  private liveOf(userId: string, now: string): readonly Memory[] {
    return this.memories.filter((m) => m.userId === userId && isLive(m, now));
  }

  /** `vectors`, without the one of `guarded` when that version is no longer the active one. */
  private writable(
    vectors: readonly MemoryVector[],
    guarded: EmbeddingVersion | undefined,
  ): readonly MemoryVector[] {
    if (!guarded) return vectors;
    const key = embeddingVersionKey(guarded);
    if (this.activeVersion === key) return vectors;
    return vectors.filter((v) => embeddingVersionKey(v.version) !== key);
  }

  private storeVector(memoryId: string, vector: MemoryVector): void {
    const versionKey = embeddingVersionKey(vector.version);
    const others = this.vectors.filter(
      (v) => !(v.memoryId === memoryId && v.versionKey === versionKey),
    );
    this.vectors = [
      ...others,
      { memoryId, versionKey, embedding: new Float32Array(vector.embedding) },
    ];
  }
}
