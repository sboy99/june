import type { ISpanExporter, SpanData } from "./span.ts";

/** Collects ended spans for assertions in tests. */
export class InMemorySpanExporter implements ISpanExporter {
  private readonly collected: SpanData[] = [];

  get spans(): readonly SpanData[] {
    return this.collected;
  }

  export(span: SpanData): void {
    this.collected.push(span);
  }
}
