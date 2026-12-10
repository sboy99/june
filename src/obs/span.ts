export type AttributeValue = string | number | boolean;
export type Attributes = Readonly<Record<string, AttributeValue>>;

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
  readonly attributes: Attributes;
  readonly status: SpanStatus;
}

/** Receives each span once, when it ends. Swapping the backend means swapping this. */
export interface ISpanExporter {
  export(span: SpanData): void;
}
