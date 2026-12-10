import type { ISpanExporter, SpanData } from "./span.ts";

/** Collects ended spans for assertions in tests. */
export class InMemorySpanExporter implements ISpanExporter {
  private readonly collected: SpanData[] = [];

  public get spans(): readonly SpanData[] {
    return this.collected;
  }

  public export(span: SpanData): void {
    this.collected.push(span);
  }
}
