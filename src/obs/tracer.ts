import type { Attributes, AttributeValue, ISpanExporter, SpanStatus } from "./span.ts";

export interface StartSpanOptions {
  readonly traceId?: string;
  readonly parent?: ActiveSpan;
  readonly attributes?: Attributes;
}

const randomHex = (bytes: number): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, "0")).join("");

const TRACE_ID_BYTES = 16;
const SPAN_ID_BYTES = 8;

/** A span that is still open. Exported to the exporter exactly once, on `end()`. */
export class ActiveSpan {
  private attributes: Record<string, AttributeValue>;
  private status: SpanStatus = { code: "ok" };
  private ended = false;
  private readonly startTimeMs = Date.now();

  constructor(
    private readonly exporter: ISpanExporter,
    readonly name: string,
    readonly traceId: string,
    readonly spanId: string,
    private readonly parentSpanId: string | undefined,
    attributes: Attributes,
  ) {
    this.attributes = { ...attributes };
  }

  setAttribute(key: string, value: AttributeValue): void {
    this.attributes[key] = value;
  }

  setError(message: string): void {
    this.status = { code: "error", message };
  }

  end(): void {
    if (this.ended) return;
    this.ended = true;
    this.exporter.export({
      name: this.name,
      traceId: this.traceId,
      spanId: this.spanId,
      ...(this.parentSpanId === undefined ? {} : { parentSpanId: this.parentSpanId }),
      startTimeMs: this.startTimeMs,
      endTimeMs: Date.now(),
      attributes: { ...this.attributes },
      status: this.status,
    });
  }
}

/** Hand-made OpenTelemetry-style tracer. Only this folder knows the exporter backend. */
export class Tracer {
  constructor(private readonly exporter: ISpanExporter) {}

  startSpan(name: string, options: StartSpanOptions = {}): ActiveSpan {
    const traceId = options.parent?.traceId ?? options.traceId ?? randomHex(TRACE_ID_BYTES);
    return new ActiveSpan(
      this.exporter,
      name,
      traceId,
      randomHex(SPAN_ID_BYTES),
      options.parent?.spanId,
      options.attributes ?? {},
    );
  }
}
