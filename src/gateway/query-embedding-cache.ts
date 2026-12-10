import { embeddingCacheKey } from "../core/index.ts";
import type { EmbeddingVersion, EmbedRole, IEmbedder } from "../core/index.ts";

/** Enough for the queries of the Turns in flight: each Turn embeds its message and the previous one. */
const DEFAULT_MAX_ENTRIES = 256;

/**
 * Remembers recent `query` embeddings so one Turn embeds its message once: toolset selection
 * embeds it first, Recall reads it back. Documents pass straight through. Bounded, oldest out first.
 */
export class QueryEmbeddingCache implements IEmbedder {
  private readonly vectors = new Map<string, Float32Array>();
  /** Queries being embedded right now, so parallel callers (Skill and tool matching) share one call. */
  private readonly pending = new Map<string, Promise<Float32Array | undefined>>();

  constructor(
    private readonly inner: IEmbedder,
    private readonly maxEntries = DEFAULT_MAX_ENTRIES,
  ) {}

  async embed(
    texts: readonly string[],
    version: EmbeddingVersion,
    role?: EmbedRole,
  ): Promise<readonly Float32Array[]> {
    if (role !== "query") return this.inner.embed(texts, version, role);
    const keyOf = (text: string): string => embeddingCacheKey(version, text);
    const missing = [
      ...new Set(texts.filter((t) => !this.vectors.has(keyOf(t)) && !this.pending.has(keyOf(t)))),
    ];
    if (missing.length > 0)
      this.start(missing.map(keyOf), this.inner.embed(missing, version, role));
    const found = await Promise.all(
      texts.map((t) => this.vectors.get(keyOf(t)) ?? this.pending.get(keyOf(t))),
    );
    return found.flatMap((vector) => (vector ? [vector] : []));
  }

  /** Shares one embed call with every concurrent request for the same queries; a failure caches nothing. */
  private start(keys: readonly string[], batch: Promise<readonly Float32Array[]>): void {
    keys.forEach((key, i) =>
      this.pending.set(
        key,
        batch.then((vectors) => vectors[i]),
      ),
    );
    batch
      .then((vectors) => keys.forEach((key, i) => vectors[i] && this.remember(key, vectors[i])))
      .catch(() => undefined)
      .finally(() => keys.forEach((key) => this.pending.delete(key)));
  }

  private remember(key: string, vector: Float32Array): void {
    this.vectors.delete(key);
    this.vectors.set(key, vector);
    const oldest = this.vectors.keys().next();
    if (this.vectors.size > this.maxEntries && !oldest.done) this.vectors.delete(oldest.value);
  }
}
