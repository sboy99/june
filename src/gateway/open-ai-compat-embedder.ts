import { z } from "zod";

import {
  type EmbeddingVersion,
  type EmbedRole,
  type EmbedType,
  type IEmbedder,
  type ITracer,
  withSpan,
} from "../core";
import { EmbedderError, embedderErrorForStatus } from "./embedder-error.ts";

/** The `input_type` an asymmetric endpoint accepts for each role: it rejects `document` and wants `passage`. */
const INPUT_TYPE_BY_ROLE: Readonly<Record<EmbedRole, "query" | "passage">> = {
  query: "query",
  document: "passage",
};

/** Most texts sent in one `/embeddings` request. */
export const EMBED_BATCH_SIZE = 64;

export interface OpenAiCompatEmbedderOptions {
  readonly baseUrl: string;
  readonly apiKey: string;
  /** Limit for each request; a slower one fails with `EmbedderError`. */
  readonly timeoutMs: number;
  /** `asymmetric` adds `input_type` to each request; default `symmetric`. */
  readonly type?: EmbedType;
  readonly tracer: ITracer;
  readonly fetch?: typeof fetch;
}

const responseSchema = z.object({
  data: z.array(
    z.object({ index: z.number().int().nonnegative(), embedding: z.array(z.number()) }),
  ),
});

/**
 * Embeds texts through any OpenAI-compatible `/embeddings` endpoint. The Embedding version is
 * passed on every call, so one instance serves two models during a re-index.
 */
export class OpenAiCompatEmbedder implements IEmbedder {
  private readonly doFetch: typeof fetch;
  private readonly url: string;

  constructor(private readonly options: OpenAiCompatEmbedderOptions) {
    this.doFetch = options.fetch ?? fetch;
    this.url = `${options.baseUrl.replace(/\/+$/, "")}/embeddings`;
  }

  public async embed(
    texts: readonly string[],
    version: EmbeddingVersion,
    role: EmbedRole = "document",
  ): Promise<readonly Float32Array[]> {
    if (texts.length === 0) return [];
    const attributes = {
      "embed.model": version.model,
      "embed.count": texts.length,
      "embed.dim": version.dim,
    };
    return withSpan(this.options.tracer, "embed", { attributes }, async () => {
      const vectors: Float32Array[] = [];
      for (let start = 0; start < texts.length; start += EMBED_BATCH_SIZE) {
        vectors.push(
          ...(await this.embedBatch(texts.slice(start, start + EMBED_BATCH_SIZE), version, role)),
        );
      }
      return vectors;
    });
  }

  private async embedBatch(
    batch: readonly string[],
    version: EmbeddingVersion,
    role: EmbedRole,
  ): Promise<Float32Array[]> {
    const response = await this.post(batch, version.model, role);
    if (!response.ok) {
      const body = await response.text().catch(() => "");
      throw embedderErrorForStatus(response.status, body);
    }
    const parsed = responseSchema.safeParse(await readJson(response));
    if (!parsed.success) throw new EmbedderError("Embedding provider sent an unreadable response");
    return toOrderedVectors(parsed.data.data, batch.length, version.dim);
  }

  private async post(batch: readonly string[], model: string, role: EmbedRole): Promise<Response> {
    try {
      return await this.doFetch(this.url, {
        method: "POST",
        signal: AbortSignal.timeout(this.options.timeoutMs),
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${this.options.apiKey}`,
        },
        body: JSON.stringify(
          this.options.type === "asymmetric"
            ? { model, input: batch, input_type: INPUT_TYPE_BY_ROLE[role] }
            : { model, input: batch },
        ),
      });
    } catch (error) {
      if (error instanceof Error && error.name === "TimeoutError") {
        throw new EmbedderError("Embedding provider timed out");
      }
      throw new EmbedderError("Embedding provider could not be reached");
    }
  }
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    throw new EmbedderError("Embedding provider sent an unreadable response");
  }
}

/** One vector per input, in input order; a missing, repeated or wrongly sized vector is an error. */
function toOrderedVectors(
  data: readonly { index: number; embedding: readonly number[] }[],
  count: number,
  dim: number,
): Float32Array[] {
  const byIndex = new Map(data.map((item) => [item.index, item.embedding]));
  if (data.length !== count || byIndex.size !== count) {
    throw new EmbedderError(
      `Embedding provider returned ${data.length} vectors, expected ${count}`,
    );
  }
  return Array.from({ length: count }, (_, index) => {
    const embedding = byIndex.get(index);
    if (!embedding)
      throw new EmbedderError(`Embedding provider returned no vector for input ${index}`);
    if (embedding.length !== dim) {
      throw new EmbedderError(
        `Embedding provider returned dimension ${embedding.length}, expected ${dim}`,
      );
    }
    return Float32Array.from(embedding);
  });
}
