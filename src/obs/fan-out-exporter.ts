import type { ISpanExporter, SpanData } from "./span.ts";

/**
 * Hands each span to every exporter. A span ends inside the work it traces, so an exporter that
 * throws is reported to `onError` and never fails that work or starves the other exporters.
 */
export class FanOutSpanExporter implements ISpanExporter {
  constructor(
    private readonly exporters: readonly ISpanExporter[],
    private readonly onError: (error: unknown) => void,
  ) {}

  public export(span: SpanData): void {
    for (const exporter of this.exporters) {
      try {
        exporter.export(span);
      } catch (error) {
        this.onError(error);
      }
    }
  }
}
