/** The model name plus dimension that produced a vector. Vectors of different versions never mix. */
export interface EmbeddingVersion {
  readonly model: string;
  readonly dim: number;
}

/** How `JUNE_EMBED_TYPE` says the model treats queries and stored text: the same way, or differently. */
export type EmbedType = "symmetric" | "asymmetric";

/** What a text is for: a `query` is searched with; a `document` is stored and searched against. */
export type EmbedRole = "query" | "document";

/** Turns texts into vectors. Separate from `IModelGateway`. */
export interface IEmbedder {
  /**
   * One vector per text, in order, each of length `version.dim`. An asymmetric model embeds by
   * `role`; a symmetric one ignores it. Defaults to `document`.
   */
  embed(
    texts: readonly string[],
    version: EmbeddingVersion,
    role?: EmbedRole,
  ): Promise<readonly Float32Array[]>;
}

/** Canonical string form: `<model>@<dim>`. */
export function embeddingVersionKey(version: EmbeddingVersion): string {
  return `${version.model}@${version.dim}`;
}

/** The key a cached vector is stored under: its Embedding version and the embedded text. */
export function embeddingCacheKey(version: EmbeddingVersion, text: string): string {
  return `${embeddingVersionKey(version)}\n${text}`;
}

/** Inverse of `embeddingVersionKey`; null when the text is not `<model>@<positive integer>`. */
export function parseEmbeddingVersion(key: string): EmbeddingVersion | null {
  const at = key.lastIndexOf("@");
  if (at <= 0) return null;
  const dimText = key.slice(at + 1);
  if (!/^[1-9]\d*$/.test(dimText)) return null;
  return { model: key.slice(0, at), dim: Number(dimText) };
}
