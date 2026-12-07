/** The slice of a tracing span that modules use. `obs` supplies the implementation. */
export interface ITraceSpan {
  setAttribute(key: string, value: string | number | boolean): void;
  setError(message: string): void;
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
