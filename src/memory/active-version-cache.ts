import type { EmbeddingVersion, IClock, IMemoryRepository } from "@june/core";

/** How long the API trusts its last read of the active Embedding version (D8: a short cache). */
export const ACTIVE_VERSION_TTL_MS = 5_000;

export interface ActiveVersionCacheOptions {
  readonly ttlMs?: number;
  readonly clock: IClock;
}

interface Entry {
  readonly version: EmbeddingVersion | null;
  readonly readAtMs: number;
}

/**
 * The active Embedding version from `kv`, re-read at most once per TTL. A re-index switches the
 * version in another process, so readers see the switch within one TTL; `invalidate` forces a re-read.
 */
export class ActiveVersionCache {
  private entry: Entry | null = null;
  private readonly ttlMs: number;
  private readonly clock: IClock;

  constructor(
    private readonly repo: Pick<IMemoryRepository, "getActiveVersion">,
    { ttlMs = ACTIVE_VERSION_TTL_MS, clock }: ActiveVersionCacheOptions,
  ) {
    this.ttlMs = ttlMs;
    this.clock = clock;
  }

  /** Null when no version is active yet (before the first re-index). */
  public async get(): Promise<EmbeddingVersion | null> {
    const now = this.clock.now().getTime();
    if (this.entry && now - this.entry.readAtMs < this.ttlMs) return this.entry.version;
    const version = await this.repo.getActiveVersion();
    this.entry = { version, readAtMs: now };
    return version;
  }

  /** Drops the cached entry and reads the version again (a reader found no vectors under the cached one). */
  public async refresh(): Promise<EmbeddingVersion | null> {
    this.invalidate();
    return this.get();
  }

  public invalidate(): void {
    this.entry = null;
  }
}
