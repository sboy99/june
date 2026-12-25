import type { MemoryIndex } from "../memory-index";
import type { Checked } from "./types.ts";

/** Embeds the content of every allowed add and supersede in one `MemoryIndex.embed` call. */
export class OpEmbedder {
  constructor(private readonly index: Pick<MemoryIndex, "embed">) {}

  public async embed(checked: readonly Checked[]): Promise<readonly Checked[]> {
    const toEmbed = checked.flatMap((c, i) =>
      c.denied === undefined && c.op.op !== "forget" ? [i] : [],
    );
    if (toEmbed.length === 0) return checked;
    const embeddings = await this.index.embed(toEmbed.map((i) => contentOf(checked[i]!)));
    return checked.map((c, i) => {
      const at = toEmbed.indexOf(i);
      if (at < 0 || c.denied !== undefined) return c;
      return { ...c, embedding: embeddings[at]! };
    });
  }
}

function contentOf(item: Checked): string {
  return item.denied === undefined ? item.content : "";
}
