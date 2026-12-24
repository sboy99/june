import { errorName, SPAN_ATTRIBUTE, SPAN_NAME } from "@june/core";
import { ModelError } from "@june/errors";

import {
  BREAKER_STATE_VALUE,
  type Chunk,
  DEFAULT_BREAKER_COOLDOWN_MS,
  type IAuditLog,
  type IClock,
  type ILogger,
  type IMetrics,
  type IModelGateway,
  type ITracer,
  type ITraceSpan,
  METRIC,
  type ModelRequest,
  type ModelUsage,
  safeErrorText,
  sha256Hex,
  type Tier,
} from "../core";
import { CallDeadline, DEADLINE_HIT } from "./call-deadline.ts";
import { type BreakerOptions, type BreakerState, CircuitBreaker } from "./circuit-breaker.ts";
import { ModelProviderError } from "./model-provider-error.ts";
import { type RetryOptions, RetryPolicy } from "./retry-policy.ts";

const DEFAULT_BREAKER: BreakerOptions = {
  failureThreshold: 3,
  cooldownMs: DEFAULT_BREAKER_COOLDOWN_MS,
};
const NO_RETRIES: RetryOptions = { maxRetries: 0, baseDelayMs: 0, maxDelayMs: 0 };

export interface ModelStreamProvider {
  stream(request: ModelRequest, model: string): AsyncIterable<Chunk>;
}

export type TierModels = Readonly<Record<Tier, string>>;

/** Gateway behaviour: a time-to-first-chunk limit, and an optional single retry on another model. */
export interface GatewayOptions {
  /** How long to wait for the first chunk of an attempt; unset means wait indefinitely. */
  readonly timeoutMs?: number | undefined;
  /** Retried once if the first attempt fails or is late; needs `audit` to record the switch. */
  readonly fallbackModel?: string | undefined;
  readonly audit?: IAuditLog | undefined;
  /** Overall time limit of one call, including retries and the Fallback; unset means none. */
  readonly deadlineMs?: number | undefined;
  /** Per-model breaker thresholds; defaults to 3 failures and a 30 s cooldown. */
  readonly breaker?: BreakerOptions | undefined;
  /** Same-model retries on 429 and 5xx before the first chunk; defaults to none. */
  readonly retry?: RetryOptions | undefined;
  /** Receives breaker transitions. */
  readonly logger?: ILogger | undefined;
  /** Receives breaker transitions and state, and the tokens of each call. */
  readonly metrics?: IMetrics | undefined;
  /** Jitter source for backoff, in [0, 1). Defaults to `Math.random`. */
  readonly random?: (() => number) | undefined;
}

/** Resolves a Tier to its model, streams from the provider, and traces each call. */
export class ModelGateway implements IModelGateway {
  private readonly breakers = new Map<string, CircuitBreaker>();
  private readonly retryPolicy: RetryPolicy;

  constructor(
    private readonly provider: ModelStreamProvider,
    private readonly models: TierModels,
    private readonly tracer: ITracer,
    private readonly clock: IClock,
    private readonly options: GatewayOptions = {},
  ) {
    this.retryPolicy = new RetryPolicy(options.retry ?? NO_RETRIES, options.random);
  }

  public async *stream(request: ModelRequest, tier: Tier): AsyncGenerator<Chunk> {
    const deadline = new CallDeadline(this.options.deadlineMs, request.signal);
    try {
      yield* this.streamWithFallback(request, deadline, this.models[tier]);
    } finally {
      deadline.clear();
    }
  }

  private async *streamWithFallback(
    request: ModelRequest,
    deadline: CallDeadline,
    primaryModel: string,
  ): AsyncGenerator<Chunk> {
    try {
      yield* this.runModel(request, deadline, primaryModel);
      return;
    } catch (error) {
      if (!(error instanceof BeforeFirstChunk)) throw error;
      const { fallbackModel } = this.options;
      if (
        fallbackModel === undefined ||
        fallbackModel === primaryModel ||
        request.signal?.aborted
      ) {
        throw error.cause;
      }
      await this.recordFallback(request, primaryModel, fallbackModel);
      try {
        yield* this.runModel(request, deadline, fallbackModel);
      } catch (fallbackError) {
        throw fallbackError instanceof BeforeFirstChunk ? fallbackError.cause : fallbackError;
      }
    }
  }

  /** One model through its breaker, with same-model retries for failures before the first chunk. */
  private async *runModel(
    request: ModelRequest,
    deadline: CallDeadline,
    model: string,
  ): AsyncGenerator<Chunk> {
    const breaker = this.breakerFor(model);
    let lastError: unknown;
    for (let attemptNo = 0; ; attemptNo++) {
      if (!breaker.tryAcquire()) {
        throw new BeforeFirstChunk(
          lastError ?? new ModelError(`Circuit open for ${model}`, { retryable: true }),
        );
      }
      try {
        yield* this.attempt(request, deadline, model, breaker);
        return;
      } catch (error) {
        if (!(error instanceof BeforeFirstChunk)) throw error;
        lastError = error.cause;
        if (!this.retryPolicy.shouldRetry(attemptNo, error.cause) || deadline.signal.aborted)
          throw error;
        await sleepUnless(this.retryPolicy.delayMs(attemptNo), deadline.signal);
        if (deadline.hasExpired) throw deadline.error();
        if (deadline.signal.aborted) throw error;
      }
    }
  }

  private breakerFor(model: string): CircuitBreaker {
    const existing = this.breakers.get(model);
    if (existing) return existing;
    const breaker = new CircuitBreaker(
      this.options.breaker ?? DEFAULT_BREAKER,
      this.clock,
      (from, to) => this.reportTransition(model, from, to),
    );
    this.breakers.set(model, breaker);
    return breaker;
  }

  private reportTransition(model: string, from: BreakerState, to: BreakerState): void {
    const log = to === "open" ? this.options.logger?.warn : this.options.logger?.info;
    log?.call(this.options.logger, "model circuit breaker transition", { model, from, to });
    this.options.metrics?.counter(METRIC.breakerTransition, { model, from, to });
    this.options.metrics?.histogram(METRIC.breakerState, BREAKER_STATE_VALUE[to], { model });
  }

  /**
   * Streams one attempt and reports its verdict to the breaker: a finished stream is a success, a failure before the
   * first chunk (or the deadline at any point) a failure, anything else (a client abort, a mid-stream error) none. A failure before the first chunk is wrapped in `BeforeFirstChunk`.
   */
  private async *attempt(
    request: ModelRequest,
    deadline: CallDeadline,
    model: string,
    breaker: CircuitBreaker,
  ): AsyncGenerator<Chunk> {
    const span = this.startChatSpan(request, model);
    const { timeoutMs } = this.options;
    const controller = new AbortController();
    const signal = AbortSignal.any([deadline.signal, controller.signal]);
    const iterator = this.provider.stream({ ...request, signal }, model)[Symbol.asyncIterator]();
    let started = false;
    let alive = false;
    let judged = false;
    let calledTool = false;
    try {
      while (true) {
        const pending = Promise.race([iterator.next(), deadline.expired]);
        const step =
          alive || timeoutMs === undefined
            ? await pending
            : await withTimeout(pending, timeoutMs, controller);
        if (step === DEADLINE_HIT) throw deadline.error();
        if (step.done) {
          judged = true;
          breaker.recordSuccess();
          return;
        }
        alive = true;
        const chunk = step.value;
        if (chunk.type === "thinking") {
          yield chunk;
          continue;
        }
        started = true;
        if (chunk.type === "tool_call") calledTool = true;
        if (chunk.type === "usage") {
          this.recordUsage(span, model, chunk.usage);
          span.setAttribute(SPAN_ATTRIBUTE.finishReason, calledTool ? "tool_use" : "end_turn");
        }
        yield chunk;
      }
    } catch (error) {
      span.setError(errorName(error));
      if (deadline.hasExpired) {
        breaker.recordFailure();
        judged = true;
        throw deadline.error();
      }
      if (started || request.signal?.aborted) throw error;
      judged = true;
      breaker.recordFailure();
      throw new BeforeFirstChunk(error);
    } finally {
      if (!judged) breaker.release();
      span.end();
      if (!controller.signal.aborted) controller.abort();
    }
  }

  private startChatSpan(request: ModelRequest, model: string): ITraceSpan {
    return this.tracer.startSpan(SPAN_NAME.chat, {
      traceId: request.envelope.traceId,
      ...(request.parentSpan === undefined ? {} : { parent: request.parentSpan }),
      attributes: {
        "gen_ai.operation.name": "chat",
        [SPAN_ATTRIBUTE.model]: model,
        ...(request.promptVersionId === undefined
          ? {}
          : { "prompt.version_id": request.promptVersionId }),
      },
    });
  }

  private recordUsage(span: ITraceSpan, model: string, usage: ModelUsage): void {
    span.setAttribute(SPAN_ATTRIBUTE.inputTokens, usage.inputTokens);
    span.setAttribute(SPAN_ATTRIBUTE.outputTokens, usage.outputTokens);
    this.options.metrics?.counter(
      METRIC.modelTokens,
      { model, direction: "input" },
      usage.inputTokens,
    );
    this.options.metrics?.counter(
      METRIC.modelTokens,
      { model, direction: "output" },
      usage.outputTokens,
    );
  }

  private async recordFallback(request: ModelRequest, from: string, to: string): Promise<void> {
    await this.options.audit?.append({
      envelope: request.envelope,
      action: "model.fallback",
      payloadHash: await sha256Hex(`${from}->${to}`),
      occurredAt: this.clock.now().toISOString(),
    });
  }
}

/** A failed attempt that had emitted nothing, so it is safe to retry on the Fallback. */
class BeforeFirstChunk extends Error {
  constructor(override readonly cause: unknown) {
    super("attempt failed before first chunk");
  }
}

async function withTimeout<T>(
  pending: Promise<T>,
  timeoutMs: number,
  controller: AbortController,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new ModelProviderError("Model provider timed out"));
    }, timeoutMs);
  });
  try {
    return await Promise.race([pending, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** Waits `ms`, or less when the signal aborts. */
function sleepUnless(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
    function done(): void {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
  });
}
