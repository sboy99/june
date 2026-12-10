import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

import type { ISpanExporter, SpanData } from "./span.ts";

/** Appends each ended span as one JSON line. Used in dev. */
export class FileSpanExporter implements ISpanExporter {
  constructor(private readonly path: string) {
    mkdirSync(dirname(path), { recursive: true });
  }

  public export(span: SpanData): void {
    appendFileSync(this.path, `${JSON.stringify(span)}\n`);
  }
}
