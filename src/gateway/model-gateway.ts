import { safeErrorText, type Chunk, type IModelGateway, type ITracer, type ModelRequest, type Tier } from "../core/index.ts";

export interface ModelStreamProvider {
  stream(request: ModelRequest, model: string): AsyncIterable<Chunk>;
}

export type TierModels = Readonly<Record<Tier, string>>;

/** Resolves a Tier to its model, streams from the provider, and traces each call. */
export class ModelGateway implements IModelGateway {
  constructor(
    private readonly provider: ModelStreamProvider,
    private readonly models: TierModels,
    private readonly tracer: ITracer,
  ) {}

  async *stream(request: ModelRequest, tier: Tier): AsyncGenerator<Chunk> {
    const model = this.models[tier];
    const span = this.tracer.startSpan("chat", {
      traceId: request.envelope.traceId,
      attributes: { "gen_ai.operation.name": "chat", "gen_ai.request.model": model },
    });
    try {
      for await (const chunk of this.provider.stream(request, model)) {
        if (chunk.type === "usage") {
          span.setAttribute("gen_ai.usage.input_tokens", chunk.usage.inputTokens);
          span.setAttribute("gen_ai.usage.output_tokens", chunk.usage.outputTokens);
        }
        yield chunk;
      }
    } catch (error) {
      span.setError(safeErrorText(error));
      throw error;
    } finally {
      span.end();
    }
  }
}
