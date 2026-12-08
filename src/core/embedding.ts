/** The model name plus dimension that produced a vector. Vectors of different versions never mix. */
export interface EmbeddingVersion {
  readonly model: string;
  readonly dim: number;
}

/** Turns texts into vectors. Separate from `IModelGateway`. */
export interface IEmbedder {
  /** One vector per text, in order, each of length `version.dim`. */
  embed(texts: readonly string[], version: EmbeddingVersion): Promise<readonly Float32Array[]>;
}

/** Canonical string form: `<model>@<dim>`. */
export function embeddingVersionKey(version: EmbeddingVersion): string {
  return `${version.model}@${version.dim}`;
}

/** Inverse of `embeddingVersionKey`; null when the text is not `<model>@<positive integer>`. */
export function parseEmbeddingVersion(key: string): EmbeddingVersion | null {
  const at = key.lastIndexOf("@");
  if (at <= 0) return null;
  const dimText = key.slice(at + 1);
  if (!/^[1-9]\d*$/.test(dimText)) return null;
  return { model: key.slice(0, at), dim: Number(dimText) };
}
