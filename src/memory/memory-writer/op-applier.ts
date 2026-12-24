import { provenanceOf, sha256Hex } from "@june/core";
import type {
  Envelope,
  IIdGenerator,
  IMemoryRepository,
  Memory,
  MemoryOp,
  MemoryOpRecord,
  NewMemory,
} from "@june/core";

import type { MemoryIndex } from "../memory-index";
import type { TtlPolicy } from "../ttl-policy.ts";
import { type Checked, MEMORY_NOT_FOUND, type Outcome } from "./types.ts";

/**
 * Stores one checked op and its `memory_ops` row together (one transaction), so a crash never
 * leaves one without the other. A denied op changes no Memory, so its row is appended alone.
 */
export class OpApplier {
  constructor(
    private readonly repo: IMemoryRepository,
    private readonly ttl: TtlPolicy,
    private readonly ids: IIdGenerator,
    private readonly index: Pick<MemoryIndex, "add">,
  ) {}

  public async apply(item: Checked, envelope: Envelope, now: string): Promise<Outcome> {
    const { op } = item;
    const targetId = op.op === "add" ? null : op.targetId;
    if (item.denied !== undefined) {
      const raw = op.op === "forget" ? null : await sha256Hex(op.memory.content);
      return this.deny(op, envelope, now, denied(item.denied, targetId, raw));
    }
    if (op.op === "forget") return this.forget(op, envelope, now);
    if (op.op === "supersede") {
      const target = await this.repo.findById(envelope.userId, op.targetId);
      if (!target || target.supersededBy) {
        return this.deny(
          op,
          envelope,
          now,
          denied(MEMORY_NOT_FOUND, op.targetId, await sha256Hex(op.memory.content)),
        );
      }
    }
    const memory = this.newMemory(op.memory, item.content, envelope.userId, now);
    const outcome: Outcome = {
      result: { status: "written", memory },
      memoryId: memory.id,
      contentHash: await sha256Hex(memory.content),
    };
    await this.index.add(memory, item.embedding, {
      ...(op.op === "supersede" ? { supersedes: op.targetId } : {}),
      op: this.opRecord(op, outcome, envelope, now),
    });
    return outcome;
  }

  private async forget(
    op: Extract<MemoryOp, { op: "forget" }>,
    envelope: Envelope,
    now: string,
  ): Promise<Outcome> {
    const { targetId } = op;
    const target = await this.repo.findById(envelope.userId, targetId);
    if (!target) return this.deny(op, envelope, now, denied(MEMORY_NOT_FOUND, targetId, null));
    const outcome: Outcome = {
      result: { status: "forgotten", memoryId: targetId },
      memoryId: targetId,
      contentHash: await sha256Hex(target.content),
    };
    const deleted = await this.repo.hardDelete(
      envelope.userId,
      targetId,
      this.opRecord(op, outcome, envelope, now),
    );
    return deleted
      ? outcome
      : this.deny(op, envelope, now, denied(MEMORY_NOT_FOUND, targetId, null));
  }

  private async deny(
    op: MemoryOp,
    envelope: Envelope,
    now: string,
    outcome: Outcome,
  ): Promise<Outcome> {
    await this.repo.appendOp(this.opRecord(op, outcome, envelope, now));
    return outcome;
  }

  private newMemory(memory: NewMemory, content: string, userId: string, now: string): Memory {
    return {
      id: this.ids.next(),
      userId,
      kind: memory.kind,
      content,
      importance: memory.importance,
      confidence: memory.confidence,
      provenance: memory.provenance,
      supersededBy: null,
      createdAt: now,
      expiresAt: this.ttl.expiresAt(memory, now),
      lastRecalledAt: null,
    };
  }

  private opRecord(
    op: MemoryOp,
    outcome: Outcome,
    envelope: Envelope,
    now: string,
  ): MemoryOpRecord {
    const { result, memoryId, contentHash } = outcome;
    return {
      id: this.ids.next(),
      userId: envelope.userId,
      memoryId,
      op: op.op,
      verdict: result.status,
      reason: result.status === "denied" ? result.reason : null,
      source: provenanceOf(op).source,
      contentHash,
      traceId: provenanceOf(op).traceId || envelope.traceId,
      opKey: op.key ?? null,
      createdAt: now,
    };
  }
}

function denied(reason: string, memoryId: string | null, contentHash: string | null): Outcome {
  return { result: { status: "denied", reason }, memoryId, contentHash };
}
