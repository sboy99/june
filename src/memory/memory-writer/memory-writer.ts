import type { Envelope, IClock, IMemoryWriter, MemoryOp, MemoryOpResult } from "@june/core";

import { createMemoryWriterParts, type MemoryWriterParts } from "./memory-writer-parts.ts";
import type { Checked, MemoryWriterDeps } from "./types.ts";

/**
 * The only write path into memory. Each op passes Gate 3 alone; every op that may be written is
 * embedded before anything is stored, so an embedder failure writes and records nothing. Then each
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
  ): Promise<readonly MemoryOpResult[]> {
    const checked = await this.parts.embedder.embed(
      await Promise.all(ops.map((op) => this.parts.checker.check(op, envelope))),
    );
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
