import { type IClock, type ITraceWatcher, type OpenSpanData, toHex } from "@june/core";

import type { Attributes, AttributeValue, ISpanExporter, SpanStatus } from "./span.ts";

export interface StartSpanOptions {
  readonly traceId?: string;
  readonly parent?: ActiveSpan;
  readonly attributes?: Attributes;
}

const randomHex = (bytes: number): string => toHex(crypto.getRandomValues(new Uint8Array(bytes)));

const TRACE_ID_BYTES = 16;
const SPAN_ID_BYTES = 8;

/** Told as a span starts and ends. */
interface SpanHooks {
  readonly onEnd: (span: ActiveSpan) => void;
}

/** A span that is still open. Exported to the exporter exactly once, on `end()`. */
export class ActiveSpan {
  private attributes: Record<string, AttributeValue>;
  private status: SpanStatus = { code: "ok" };
  private ended = false;
  private readonly startTimeMs: number;

  constructor(
    private readonly exporter: ISpanExporter,
    private readonly clock: IClock,
    readonly name: string,
    readonly traceId: string,
    readonly spanId: string,
    private readonly parentSpanId: string | undefined,
    attributes: Attributes,
    private readonly hooks: SpanHooks,
  ) {
    this.attributes = { ...attributes };
    this.startTimeMs = clock.now().getTime();
  }

  public setAttribute(key: string, value: AttributeValue): void {
    this.attributes[key] = value;
  }

  public setError(message: string): void {
    this.status = { code: "error", message };
  }

  /** A span serialises as its own data, never its collaborators: the exporter reaches the database. */
  public toJSON(): object {
    const { name, traceId, spanId, parentSpanId, attributes, status } = this;
    return { name, traceId, spanId, parentSpanId, attributes, status };
  }

  /** The span as it stands, before its end. */
  public snapshot(): OpenSpanData {
    const { name, traceId, spanId, parentSpanId, startTimeMs } = this;
    return {
      name,
      traceId,
      spanId,
      ...(parentSpanId === undefined ? {} : { parentSpanId }),
      startTimeMs,
      attributes: { ...this.attributes },
    };
  }

  public end(): void {
    if (this.ended) return;
    this.ended = true;
    try {
      this.exporter.export({
        ...this.snapshot(),
        endTimeMs: this.clock.now().getTime(),
        status: this.status,
      });
    } finally {
      this.hooks.onEnd(this);
    }
  }
}

/** Hand-made OpenTelemetry-style tracer. Only this folder knows the exporter backend. */
export class Tracer implements ITraceWatcher {
  private readonly open = new Map<string, ReadonlySet<ActiveSpan>>();
  private readonly watchers = new Map<string, ReadonlySet<() => void>>();

  constructor(
    private readonly exporter: ISpanExporter,
    private readonly clock: IClock,
  ) {}

  public startSpan(name: string, options: StartSpanOptions = {}): ActiveSpan {
    const traceId = options.parent?.traceId ?? options.traceId ?? randomHex(TRACE_ID_BYTES);
    const span = new ActiveSpan(
      this.exporter,
      this.clock,
      name,
      traceId,
      randomHex(SPAN_ID_BYTES),
      options.parent?.spanId,
      options.attributes ?? {},
      { onEnd: (ended) => this.close(ended) },
    );
    this.open.set(traceId, new Set([...(this.open.get(traceId) ?? []), span]));
    this.notify(traceId);
    return span;
  }

  public openSpans(traceId: string): readonly OpenSpanData[] {
    return [...(this.open.get(traceId) ?? [])].map((span) => span.snapshot());
  }

  public watch(traceId: string, onChange: () => void): () => void {
    this.watchers.set(traceId, new Set([...(this.watchers.get(traceId) ?? []), onChange]));
    return () => drop(this.watchers, traceId, onChange);
  }

  private close(span: ActiveSpan): void {
    drop(this.open, span.traceId, span);
    this.notify(span.traceId);
  }

  private notify(traceId: string): void {
    for (const onChange of this.watchers.get(traceId) ?? []) onChange();
  }
}

/** Takes `gone` out of the set at `key`, and the key out with the last one. */
function drop<T>(sets: Map<string, ReadonlySet<T>>, key: string, gone: T): void {
  const left = [...(sets.get(key) ?? [])].filter((item) => item !== gone);
  if (left.length > 0) sets.set(key, new Set(left));
  else sets.delete(key);
}
