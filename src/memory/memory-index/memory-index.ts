import { embeddingVersionKey } from "@june/core";
import type {
  AtomicOp,
  EmbeddingVersion,
  IEmbedder,
  IMemoryRepository,
  Memory,
  MemoryVector,
} from "@june/core";

/** How many Memories one backfill or re-index batch embeds. */
export const REINDEX_BATCH_SIZE = 50;

/** Where the active Embedding version comes from; `ActiveVersionCache` in production. */
export interface ActiveVersionSource {
  get(): Promise<EmbeddingVersion | null>;
  /**
   * Re-reads the version, bypassing any cache. A query calls it when its version finds no vectors: a
   * re-index may have switched and deleted them since the read. An uncached source leaves it out and
   * `get` is read again.
   */
  refresh?(): Promise<EmbeddingVersion | null>;
}

/** A source that reads the repository every time, for processes that only write, fill or re-index. */
export function uncachedVersions(
  repo: Pick<IMemoryRepository, "getActiveVersion">,
): ActiveVersionSource {
  return { get: () => repo.getActiveVersion() };
}

export interface MemoryIndexDeps {
  readonly repo: Pick<
    IMemoryRepository,
    | "insertWithVectors"
    | "vectorSearch"
    | "listLive"
    | "listMissingVectors"
    | "putVector"
    | "putActiveVector"
    | "getActiveVersion"
  >;
  readonly embedder: IEmbedder;
  /** The version queries use; it may be cached. Writes and backfill always read the repository. */
  readonly versions: ActiveVersionSource;
  /**
   * The wanted Embedding version (`JUNE_EMBED_MODEL` at `JUNE_EMBED_DIM`). A write embeds with the
   * active version in the database and, while a re-index runs (active differs), with this one too.
   * With no active version yet, only this one. A caller that never writes passes null.
   */
  readonly wantedVersion: EmbeddingVersion | null;
}

/** The vectors of one text to be stored; none while the embedder is down. */
export interface DocumentEmbedding {
  readonly vectors: readonly MemoryVector[];
  /** The version that was active when `vectors` were embedded. */
  readonly activeAtEmbed?: EmbeddingVersion;
}

export const NOT_EMBEDDED: DocumentEmbedding = { vectors: [] };

/** What a query by meaning found under `version`; null when no version is active yet. */
export interface MeaningMatches {
  readonly version: EmbeddingVersion | null;
  /** Nearest first, or newest first when they are stand-ins. */
  readonly memories: readonly Memory[];
  /** The query could not be embedded: `memories` are the newest Semantic ones instead. */
  readonly standIn: boolean;
}

/**
 * The one owner of the promise that a stored Memory can be found by meaning, and of what happens
 * while the embedder is down: a write is stored without a vector, a query gets the newest Semantic
 * memories as stand-ins, and `backfill` adds the missing vectors afterwards. Store errors reject.
 */
export class MemoryIndex {
  constructor(private readonly deps: MemoryIndexDeps) {}

  /** One embedding per text, in order. Embed before storing: this never rejects on the embedder. */
  public async embed(texts: readonly string[]): Promise<readonly DocumentEmbedding[]> {
    const active = await this.deps.repo.getActiveVersion();
    const versions = this.writeVersions(active);
    let batches: readonly (readonly Float32Array[])[];
    try {
      batches = await Promise.all(versions.map((v) => this.deps.embedder.embed(texts, v)));
    } catch {
      // The embedder's `embed` span records why.
      return texts.map(() => NOT_EMBEDDED);
    }
    return texts.map((_, at) => ({
      ...(active ? { activeAtEmbed: active } : {}),
      vectors: versions.map((version, v) => ({ version, embedding: batches[v]![at]! })),
    }));
  }

  /**
   * Stores one Memory with what `embed` returned for it. If a re-index switched versions since,
   * the old version's vector is dropped and `backfill` fills the new one.
   */
  public async add(
    memory: Memory,
    { vectors, activeAtEmbed }: DocumentEmbedding,
    atomic: Omit<AtomicOp, "onlyWhileActive"> = {},
  ): Promise<void> {
    await this.deps.repo.insertWithVectors(memory, vectors, {
      ...atomic,
      ...(activeAtEmbed ? { onlyWhileActive: activeAtEmbed } : {}),
    });
  }

  /** The user's live Memories nearest to `text`, at most `limit`. */
  public async search(
    userId: string,
    text: string,
    now: string,
    limit: number,
  ): Promise<MeaningMatches> {
    const version = await this.deps.versions.get();
    if (!version) return { version, memories: [], standIn: false };
    const found = await this.searchCurrent(userId, text, version, now, limit);
    if (found.hits !== null)
      return { version: found.version, memories: found.hits, standIn: false };
    const recent = await this.deps.repo.listLive(userId, now, "semantic");
    return { version: found.version, memories: recent.slice(0, limit), standIn: true };
  }

  /**
   * Embeds one batch of Memories missing the active version and returns how many got a vector. It
   * takes no lock, so a re-index may switch versions while the embedder answers; those vectors are
   * dropped, and the next call fills the new version. Rejects while the embedder is down.
   */
  public async backfill(limit = REINDEX_BATCH_SIZE): Promise<number> {
    const active = await this.deps.repo.getActiveVersion();
    if (!active) return 0;
    let stored = 0;
    for (const { memory, vector } of await this.embedMissing(active, limit)) {
      if (await this.deps.repo.putActiveVector(memory.userId, memory.id, vector)) stored += 1;
    }
    return stored;
  }

  /**
   * Embeds one batch of Memories missing `version`, which need not be active (re-index). Returns how
   * many; 0 means none are missing. Rejects while the embedder is down.
   */
  public async fill(version: EmbeddingVersion, limit = REINDEX_BATCH_SIZE): Promise<number> {
    const batch = await this.embedMissing(version, limit);
    for (const { memory, vector } of batch) {
      await this.deps.repo.putVector(memory.userId, memory.id, vector);
    }
    return batch.length;
  }

  private writeVersions(active: EmbeddingVersion | null): readonly EmbeddingVersion[] {
    const wanted = this.deps.wantedVersion;
    if (!wanted) return active ? [active] : [];
    if (!active || embeddingVersionKey(active) === embeddingVersionKey(wanted)) return [wanted];
    return [active, wanted];
  }

  /**
   * Vector search under `version`. Empty means it may be stale (a re-index switched and deleted that
   * version's vectors), so it re-reads the version and retries if it changed. Returns the version
   * searched last.
   */
  private async searchCurrent(
    userId: string,
    text: string,
    version: EmbeddingVersion,
    now: string,
    limit: number,
  ): Promise<{ readonly version: EmbeddingVersion; readonly hits: readonly Memory[] | null }> {
    const hits = await this.vectorSearch(userId, text, version, now, limit);
    if (hits === null || hits.length > 0) return { version, hits };
    const { versions } = this.deps;
    const fresh = await (versions.refresh ? versions.refresh() : versions.get());
    if (!fresh || embeddingVersionKey(fresh) === embeddingVersionKey(version))
      return { version, hits };
    return { version: fresh, hits: await this.vectorSearch(userId, text, fresh, now, limit) };
  }

  /** Null when the embedder fails; its `embed` span records why. */
  private async vectorSearch(
    userId: string,
    text: string,
    version: EmbeddingVersion,
    now: string,
    limit: number,
  ): Promise<readonly Memory[] | null> {
    let embedding: Float32Array | undefined;
    try {
      [embedding] = await this.deps.embedder.embed([text], version, "query");
    } catch {
      return null;
    }
    if (!embedding) return [];
    return this.deps.repo.vectorSearch(userId, embedding, version, limit, now);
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
}
