import type { EmbeddingVersion, EmbedRole, IEmbedder } from "../core/index.ts";

const WORD = /[\p{L}\p{N}]+/gu;
const FNV_OFFSET = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

/** FNV-1a over UTF-16 code units: stable across runs, no dependencies. */
function hashWord(word: string): number {
  let hash = FNV_OFFSET;
  for (let i = 0; i < word.length; i++) {
    hash = Math.imul(hash ^ word.charCodeAt(i), FNV_PRIME);
  }
  return hash >>> 0;
}

/** Hashed bag of words, normalised to unit length. Text with no words maps to the first axis. */
function embedText(text: string, dim: number): Float32Array {
  const vector = new Float32Array(dim);
  for (const word of text.toLowerCase().match(WORD) ?? []) {
    const slot = hashWord(word) % dim;
    vector[slot] = (vector[slot] ?? 0) + 1;
  }
  const norm = Math.hypot(...vector);
  if (norm === 0) {
    vector[0] = 1;
    return vector;
  }
  return vector.map((value) => value / norm);
}

/**
 * Deterministic embedder for tests and hard Evals: identical text gives identical vectors and
 * texts that share words are closer than texts that do not. No network.
 */
export class FakeEmbedder implements IEmbedder {
  async embed(
    texts: readonly string[],
    version: EmbeddingVersion,
    _role?: EmbedRole,
  ): Promise<readonly Float32Array[]> {
    return texts.map((text) => embedText(text, version.dim));
  }
}
