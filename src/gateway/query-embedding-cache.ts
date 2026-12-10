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
    const missing = [...new Set(texts.filter((t) => !this.vectors.has(keyOf(t))))];
    if (missing.length > 0) {
      const vectors = await this.inner.embed(missing, version, role);
      missing.forEach((text, i) => {
        const vector = vectors[i];
        if (vector) this.remember(keyOf(text), vector);
      });
    }
    return texts.flatMap((t) => {
      const vector = this.vectors.get(keyOf(t));
      return vector ? [vector] : [];
    });
  }

  private remember(key: string, vector: Float32Array): void {
    this.vectors.delete(key);
    this.vectors.set(key, vector);
    const oldest = this.vectors.keys().next();
    if (this.vectors.size > this.maxEntries && !oldest.done) this.vectors.delete(oldest.value);
  }
}
