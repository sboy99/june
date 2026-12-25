import { SPAN_ATTRIBUTE } from "@june/core";
import type {
  Envelope,
  IClock,
  IMemoryWriter,
  ITraceSpan,
  MemoryOp,
  MemoryOpResult,
} from "@june/core";

import { createMemoryWriterParts, type MemoryWriterParts } from "./memory-writer-parts.ts";
import type { Checked, MemoryWriterDeps } from "./types.ts";

/**
 * The only write path into memory. Each op passes Gate 3 alone; every op that may be written is
 * embedded (`MemoryIndex`) before anything is stored, and an embedder outage stores it without a
 * vector. Then each
 * op is applied in order and records one `memory_ops` row, one audit row and, when written or
 * forgotten, its domain event. A denied op does not stop the others.
 */
export class MemoryWriter implements IMemoryWriter {
  private readonly clock: IClock;

  constructor(
    deps: MemoryWriterDeps,
    private readonly parts: MemoryWriterParts = createMemoryWriterParts(deps),
  ) {
    this.clock = deps.clock;
  }

  public async apply(
    ops: readonly MemoryOp[],
    envelope: Envelope,
    span?: ITraceSpan,
  ): Promise<readonly MemoryOpResult[]> {
    const judged = await Promise.all(ops.map((op) => this.parts.checker.check(op, envelope)));
    span?.setAttribute(SPAN_ATTRIBUTE.gate3Verdict, gate3Verdict(judged));
    const checked = await this.parts.embedder.embed(judged);
    return checked.reduce<Promise<readonly MemoryOpResult[]>>(
      async (done, item) => [...(await done), await this.applyOne(item, envelope)],
      Promise.resolve([]),
    );
  }

  private async applyOne(item: Checked, envelope: Envelope): Promise<MemoryOpResult> {
    const now = this.clock.now().toISOString();
    const outcome = await this.parts.applier.apply(item, envelope, now);
    await this.parts.announcer.announce(item.op, outcome, envelope, now);
    return outcome.result;
  }
}

/** Gate 3's verdict over one write: `deny` if it denied any op, else `redact` if it changed any. */
function gate3Verdict(judged: readonly Checked[]): "allow" | "redact" | "deny" {
  if (judged.some((item) => item.denied !== undefined)) return "deny";
  const redacted = judged.some(
    (item) =>
      item.denied === undefined &&
      item.op.op !== "forget" &&
      item.content !== item.op.memory.content,
  );
  return redacted ? "redact" : "allow";
}
