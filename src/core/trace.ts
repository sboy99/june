/** The slice of a tracing span that modules use. `obs` supplies the implementation. */
export interface ITraceSpan {
  setAttribute(key: string, value: string | number | boolean): void;
  /** An error's name or a fixed code, never its message: the span is stored. */
  setError(code: string): void;
  end(): void;
}

export interface ITraceSpanOptions {
  readonly traceId?: string;
  /** Makes the new span a child of this one. */
  readonly parent?: ITraceSpan;
  readonly attributes?: Readonly<Record<string, string | number | boolean>>;
}

export interface ITracer {
  startSpan(name: string, options?: ITraceSpanOptions): ITraceSpan;
}

export type SpanStatus =
  { readonly code: "ok" } | { readonly code: "error"; readonly message: string };

/** An ended span, shaped after the OpenTelemetry span data model. */
export interface SpanData {
  readonly name: string;
  readonly traceId: string;
  readonly spanId: string;
  readonly parentSpanId?: string;
  readonly startTimeMs: number;
  readonly endTimeMs: number;
  readonly attributes: Readonly<Record<string, string | number | boolean>>;
  readonly status: SpanStatus;
}

/** A span that has started and not yet ended. */
export type OpenSpanData = Omit<SpanData, "endTimeMs" | "status">;

/** The spans of a trace as they happen: what the span store cannot say until they end. */
export interface ITraceWatcher {
  openSpans(traceId: string): readonly OpenSpanData[];
  /** Calls `onChange` at each start and end of a span of the trace, until the returned stop. */
  watch(traceId: string, onChange: () => void): () => void;
}

/** Receives each span once, when it ends. Swapping the backend means swapping this. */
export interface ISpanExporter {
  export(span: SpanData): void;
}

/** One traced Turn or Run as the list reads it. */
export interface TracedTurn {
  readonly traceId: string;
  readonly sessionId: string;
  /** The stored user message that began it; null when Gate 1 blocked it, so none was stored. */
  readonly prompt: string | null;
  readonly startedAt: string;
}

/** A stored Tool call's redacted, capped args and output. */
export interface TracedToolCall {
  readonly recordId: string;
  readonly toolName: string;
  readonly args: Readonly<Record<string, unknown>>;
  readonly output: string | null;
}

/** One trace of one user: its spans and the stored text they are about. */
export interface StoredTrace {
  readonly spans: readonly SpanData[];
  readonly prompt: string;
  readonly reply: string | null;
  readonly toolCalls: readonly TracedToolCall[];
}

/**
 * The read side of the stored spans. A trace is a user's when one of their messages carries its id,
 * or when the audit log says Gate 1 blocked their input in it.
 */
export interface ITraceReader {
  /** Newest first, at most `limit`. With a Session: the traces that have a message or block in it. */
  listTurns(
    userId: string,
    filter: { readonly sessionId?: string; readonly limit: number },
  ): Promise<readonly TracedTurn[]>;
  /** Null for an unknown trace and for another user's. */
  getTrace(userId: string, traceId: string): Promise<StoredTrace | null>;
}
