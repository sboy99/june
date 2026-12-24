import { canonicalJson, embeddingVersionKey, parseEmbeddingVersion, sha256Hex } from "@june/core";
import type {
  EmbeddingVersion,
  Envelope,
  IAuditLog,
  IClock,
  IEmbedder,
  IMemoryRepository,
  Memory,
  MemoryVector,
} from "@june/core";

export const REINDEX_LOCK = "memory.reindex";
export const REINDEX_BATCH_SIZE = 50;

/** Another process holds the re-index lock; the job fails and retries with backoff. */
export class ReindexBusy extends Error {
  constructor() {
    super("another re-index holds the memory.reindex lock");
    this.name = "ReindexBusy";
  }
}

/** The lock lease ran out mid re-index (renewal failed); stop before two runs overlap. */
export class ReindexLockLost extends Error {
  constructor() {
    super("lost the memory.reindex lock");
    this.name = "ReindexLockLost";
  }
}

export interface ReindexResult {
  /** `switched`: the target is now active; `current`: it already was. */
  readonly status: "switched" | "current";
  readonly embedded: number;
}

export interface ReindexLock {
  tryAcquire(name: string): Promise<boolean>;
  release(name: string): Promise<void>;
}

export interface ReindexerDeps {
  readonly repo: IMemoryRepository;
  readonly embedder: IEmbedder;
  readonly lock: ReindexLock;
  readonly audit: IAuditLog;
  readonly batchSize?: number;
  readonly clock: IClock;
}

/**
 * Re-embeds every not-superseded Memory under a target Embedding version without a gap (D8).
 * The writer dual-writes while it runs, so Recall keeps using the old version until `switchTo`.
 * Progress lives in the vectors themselves: a crashed run resumes with whatever is still missing.
 */
export class Reindexer {
  private readonly batchSize: number;
  private readonly clock: IClock;

  constructor(private readonly deps: ReindexerDeps) {
    this.batchSize = deps.batchSize ?? REINDEX_BATCH_SIZE;
    this.clock = deps.clock;
  }

  /** Job handler body: parses `{ version }` and runs. */
  public async handle(payload: string, envelope: Envelope): Promise<ReindexResult> {
    return this.run(parseTarget(payload), envelope);
  }

  /** Under the lock: embed until nothing is missing, then switch. Throws `ReindexBusy` if locked. */
  public async run(target: EmbeddingVersion, envelope: Envelope): Promise<ReindexResult> {
    if (!(await this.deps.lock.tryAcquire(REINDEX_LOCK))) throw new ReindexBusy();
    try {
      const active = await this.deps.repo.getActiveVersion();
      if (active && embeddingVersionKey(active) === embeddingVersionKey(target)) {
        return { status: "current", embedded: 0 };
      }
      let embedded = 0;
      for (
        let batch = await this.embedBatch(target);
        batch > 0;
        batch = await this.embedBatch(target)
      ) {
        embedded += batch;
        if (!(await this.deps.lock.tryAcquire(REINDEX_LOCK))) throw new ReindexLockLost();
      }
      await this.switchTo(target, envelope, embedded);
      return { status: "switched", embedded };
    } finally {
      await this.deps.lock.release(REINDEX_LOCK);
    }
  }

  /** Embeds one batch of Memories missing `target`. Returns how many; 0 means none are missing. */
  public async embedBatch(target: EmbeddingVersion, limit = this.batchSize): Promise<number> {
    const batch = await this.embedMissing(target, limit);
    for (const { memory, vector } of batch) {
      await this.deps.repo.putVector(memory.userId, memory.id, vector);
    }
    return batch.length;
  }

  /**
   * Embeds one batch of Memories missing the active version and returns how many got a vector. It
   * takes no lock, so a re-index may switch versions while the embedder answers; those vectors are
   * dropped, and the next call fills the new version.
   */
  public async backfill(): Promise<number> {
    const active = await this.deps.repo.getActiveVersion();
    if (!active) return 0;
    let stored = 0;
    for (const { memory, vector } of await this.embedMissing(active, this.batchSize)) {
      if (await this.deps.repo.putActiveVector(memory.userId, memory.id, vector)) stored += 1;
    }
    return stored;
  }

  private async embedMissing(
    version: EmbeddingVersion,
    limit: number,
  ): Promise<readonly { readonly memory: Memory; readonly vector: MemoryVector }[]> {
    const batch = await this.deps.repo.listMissingVectors(version, limit);
    if (batch.length === 0) return [];
    const vectors = await this.deps.embedder.embed(
      batch.map((m) => m.content),
      version,
    );
    if (vectors.length !== batch.length)
      throw new Error("embedder returned the wrong number of vectors");
    return batch.map((memory, i) => ({ memory, vector: { version, embedding: vectors[i]! } }));
  }

  /**
   * Makes `target` active in one write, then deletes the vectors of every other version and audits.
   * A reader still holding the old version in its cache falls back to a fresh read when its vector
   * search comes back empty (`MemoryRecall`), so the deletion needs no grace period.
   */
  public async switchTo(target: EmbeddingVersion, envelope: Envelope, embedded = 0): Promise<void> {
    const previous = await this.deps.repo.getActiveVersion();
    await this.deps.repo.setActiveVersion(target);
    await this.deps.repo.deleteVectorsExcept(target);
    const payload = {
      from: previous ? embeddingVersionKey(previous) : null,
      to: embeddingVersionKey(target),
      embedded,
    };
    await this.deps.audit.append({
      envelope,
      action: "memory.reindexed",
      payloadHash: await sha256Hex(canonicalJson(payload)),
      occurredAt: this.clock.now().toISOString(),
    });
  }
}

function parseTarget(payload: string): EmbeddingVersion {
  const parsed: unknown = JSON.parse(payload);
  const key =
    typeof parsed === "object" && parsed !== null
      ? (parsed as { version?: unknown }).version
      : undefined;
  const version = typeof key === "string" ? parseEmbeddingVersion(key) : null;
  if (!version) throw new Error("memory.reindex job has no valid version");
  return version;
}
