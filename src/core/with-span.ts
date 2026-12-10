import type { ITracer, ITraceSpan, ITraceSpanOptions } from "./trace.ts";

/** A span carries the error's name only: messages can hold secrets. */
const errorName = (error: unknown): string =>
  error instanceof Error ? error.name : "UnknownError";

/** Runs `run` inside a new span: a throw marks the span as failed and is rethrown, and the span always ends. */
export async function withSpan<T>(
  tracer: ITracer,
  name: string,
  options: ITraceSpanOptions,
  run: (span: ITraceSpan) => Promise<T>,
): Promise<T> {
  const span = tracer.startSpan(name, options);
  try {
    return await run(span);
  } catch (error) {
    span.setError(errorName(error));
    throw error;
  } finally {
    span.end();
  }
}

/** `withSpan` for a generator: the span stays open while the caller consumes the stream. */
export async function* withSpanStream<T, R>(
  tracer: ITracer,
  name: string,
  options: ITraceSpanOptions,
  run: (span: ITraceSpan) => AsyncGenerator<T, R>,
): AsyncGenerator<T, R> {
  const span = tracer.startSpan(name, options);
  try {
    return yield* run(span);
  } catch (error) {
    span.setError(errorName(error));
    throw error;
  } finally {
    span.end();
  }
}
