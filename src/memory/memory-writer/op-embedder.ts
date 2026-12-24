import { embeddingVersionKey } from "@june/core";
import type { EmbeddingVersion, IEmbedder, IMemoryRepository } from "@june/core";

import type { Checked } from "./types.ts";

/**
 * Embeds the content of every allowed add and supersede, one batch per write version. When the
 * embedder fails the op keeps no vectors and is still written: the worker's backfill sweep adds them.
 */
export class OpEmbedder {
  constructor(
    private readonly repo: Pick<IMemoryRepository, "getActiveVersion">,
    private readonly embedder: IEmbedder,
    private readonly wantedVersion: EmbeddingVersion,
  ) {}

  public async embed(checked: readonly Checked[]): Promise<readonly Checked[]> {
    const toEmbed = checked.flatMap((c, i) =>
      c.denied === undefined && c.op.op !== "forget" ? [i] : [],
    );
    if (toEmbed.length === 0) return checked;
    const texts = toEmbed.map((i) => contentOf(checked[i]!));
    const active = await this.repo.getActiveVersion();
    const versions = this.writeVersions(active);
    const batches = await this.tryEmbed(texts, versions);
    if (batches === null) return checked.map((c) => ({ ...c, vectors: [] }));
    return checked.map((c, i) => {
      const at = toEmbed.indexOf(i);
      if (at < 0 || c.denied !== undefined) return c;
      return {
        ...c,
        ...(active ? { activeAtEmbed: active } : {}),
        vectors: versions.map((version, v) => ({ version, embedding: batches[v]![at]! })),
      };
    });
  }

  /** Null when the embedder fails; its `embed` span records why. */
  private async tryEmbed(
    texts: readonly string[],
    versions: readonly EmbeddingVersion[],
  ): Promise<readonly (readonly Float32Array[])[] | null> {
    try {
      return await Promise.all(versions.map((v) => this.embedder.embed(texts, v)));
    } catch {
      return null;
    }
  }

  private writeVersions(active: EmbeddingVersion | null): readonly EmbeddingVersion[] {
    const wanted = this.wantedVersion;
    if (!active || embeddingVersionKey(active) === embeddingVersionKey(wanted)) return [wanted];
    return [active, wanted];
  }
}

function contentOf(item: Checked): string {
  return item.denied === undefined ? item.content : "";
}
