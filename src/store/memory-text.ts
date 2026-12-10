const WORD = /[\p{L}\p{N}]+/gu;

/** Lower-cased words of a text, punctuation dropped; shared by both keyword searches. */
export function keywordTokens(text: string): readonly string[] {
  return [...new Set(text.toLowerCase().match(WORD) ?? [])];
}

/** An FTS5 query matching any word of `text`, each quoted so user text is never FTS syntax. Null when no words. */
export function ftsAnyWordQuery(text: string): string | null {
  const tokens = keywordTokens(text);
  if (tokens.length === 0) return null;
  return tokens.map((token) => `"${token}"`).join(" OR ");
}

export function assertVectorDim(embedding: Float32Array, dim: number): void {
  if (embedding.length !== dim) {
    throw new Error(`vector has ${embedding.length} dimensions, Embedding version expects ${dim}`);
  }
}

/** Live: not superseded and not expired at `now`. */
export function isLive(
  memory: { readonly supersededBy: string | null; readonly expiresAt: string | null },
  now: string,
): boolean {
  return memory.supersededBy === null && (memory.expiresAt === null || memory.expiresAt > now);
}
