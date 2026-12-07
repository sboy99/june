import {
  safeErrorText,
  sha256Hex,
  type Chunk,
  type IAuditLog,
  type IModelGateway,
  type ITraceSpan,
  type ITracer,
  type ModelRequest,
  type Tier,
} from "../core/index.ts";
import { ModelProviderError } from "./model-provider-error.ts";

export interface ModelStreamProvider {
  stream(request: ModelRequest, model: string): AsyncIterable<Chunk>;
}

export type TierModels = Readonly<Record<Tier, string>>;

/** Fallback behaviour: retry once on `fallbackModel` if the first chunk fails or is late. */
export interface FallbackOptions {
  readonly fallbackModel: string | undefined;
  /** How long to wait for the first chunk of an attempt. */
  readonly timeoutMs: number;
  readonly audit: IAuditLog;
}

/** Resolves a Tier to its model, streams from the provider, and traces each call. */
export class ModelGateway implements IModelGateway {
  constructor(
    private readonly provider: ModelStreamProvider,
    private readonly models: TierModels,
    private readonly tracer: ITracer,
    private readonly fallback?: FallbackOptions,
  ) {}

  async *stream(request: ModelRequest, tier: Tier): AsyncGenerator<Chunk> {
    const primaryModel = this.models[tier];
    const primary = this.startAttempt(request, primaryModel);
    try {
      yield* this.attempt(request, primaryModel, primary);
      return;
    } catch (error) {
      if (!(error instanceof BeforeFirstChunk)) throw error;
      const fallbackModel = this.fallback?.fallbackModel;
      if (fallbackModel === undefined || fallbackModel === primaryModel || request.signal?.aborted) {
        throw error.cause;
      }
      await this.recordFallback(request, primaryModel, fallbackModel);
      yield* this.attempt(request, fallbackModel, this.startAttempt(request, fallbackModel, primary.span), true);
    }
  }

  private startAttempt(request: ModelRequest, model: string, parent?: ITraceSpan) {
    const span = this.tracer.startSpan("chat", {
      traceId: request.envelope.traceId,
      ...(parent === undefined ? {} : { parent }),
      attributes: { "gen_ai.operation.name": "chat", "gen_ai.request.model": model },
    });
    return { span };
  }

  /** Streams one attempt. With `final` unset, a failure before the first chunk is wrapped for fallback. */
  private async *attempt(
    request: ModelRequest,
    model: string,
    { span }: { span: ITraceSpan },
    final = false,
  ): AsyncGenerator<Chunk> {
    const timeoutMs = this.fallback?.timeoutMs;
    const controller = new AbortController();
    const signal = request.signal ? AbortSignal.any([request.signal, controller.signal]) : controller.signal;
    const iterator = this.provider.stream({ ...request, signal }, model)[Symbol.asyncIterator]();
    let started = false;
    try {
      while (true) {
        const step = started || timeoutMs === undefined
          ? await iterator.next()
          : await nextWithTimeout(iterator, timeoutMs, controller);
        if (step.done) return;
        started = true;
        const chunk = step.value;
        if (chunk.type === "usage") {
          span.setAttribute("gen_ai.usage.input_tokens", chunk.usage.inputTokens);
          span.setAttribute("gen_ai.usage.output_tokens", chunk.usage.outputTokens);
        }
        yield chunk;
      }
    } catch (error) {
      span.setError(safeErrorText(error));
      if (started || final || request.signal?.aborted) throw error;
      throw new BeforeFirstChunk(error);
    } finally {
      span.end();
      if (!controller.signal.aborted) controller.abort();
    }
  }

  private async recordFallback(request: ModelRequest, from: string, to: string): Promise<void> {
    await this.fallback?.audit.append({
      envelope: request.envelope,
      action: "model.fallback",
      payloadHash: await sha256Hex(`${from}->${to}`),
      occurredAt: new Date().toISOString(),
    });
  }
}

/** A failed attempt that had emitted nothing, so it is safe to retry on the Fallback. */
class BeforeFirstChunk extends Error {
  constructor(override readonly cause: unknown) {
    super("attempt failed before first chunk");
  }
}

async function nextWithTimeout(
  iterator: AsyncIterator<Chunk>,
  timeoutMs: number,
  controller: AbortController,
): Promise<IteratorResult<Chunk>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new ModelProviderError("Model provider timed out"));
    }, timeoutMs);
  });
  try {
    return await Promise.race([iterator.next(), timeout]);
  } finally {
    clearTimeout(timer);
  }
}
