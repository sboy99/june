import { canonicalJson, embeddingVersionKey, provenanceOf, sha256Hex } from "@june/core";
import type {
  EmbeddingVersion,
  Envelope,
  GuardVerdict,
  IAuditLog,
  IClock,
  IEmbedder,
  IEventBus,
  IGuard,
  IIdGenerator,
  IMemoryRepository,
  IMemoryWriter,
  Memory,
  MemoryOp,
  MemoryOpRecord,
  MemoryOpResult,
  MemoryVector,
  NewMemory,
} from "@june/core";

import type { TtlPolicy } from "./ttl-policy.ts";

/** The reason for a Supersede or Forget whose target is unknown, another user's, or already superseded. */
export const MEMORY_NOT_FOUND = "Memory not found.";

export interface MemoryWriterDeps {
  readonly repo: IMemoryRepository;
  /** Gate 3. It returns a verdict only; this writer records every verdict. */
  readonly gate3: IGuard;
  readonly embedder: IEmbedder;
  /**
   * The wanted Embedding version (`JUNE_EMBED_MODEL` at `JUNE_EMBED_DIM`). A write embeds with the
   * active version in the database and, while a re-index runs (active differs), with this one too.
   * With no active version yet, only this one.
   */
  readonly wantedVersion: EmbeddingVersion;
  readonly ttl: TtlPolicy;
  readonly audit: IAuditLog;
  readonly events: IEventBus;
  readonly clock: IClock;
  /** Memory ids; `memory_ops` rows always get a random UUID. */
  readonly ids: IIdGenerator;
}

/** An op after Gate 3: denied, or allowed with the (possibly redacted) content to store. */
type Checked =
  | { readonly op: MemoryOp; readonly denied: string }
  | {
      readonly op: MemoryOp;
      readonly denied?: undefined;
      readonly content: string;
      readonly vectors: readonly MemoryVector[];
    };

interface Outcome {
  readonly result: MemoryOpResult;
  readonly memoryId: string | null;
  readonly contentHash: string | null;
}

const AUDIT_ACTION = {
  written: "memory.written",
  denied: "memory.denied",
  forgotten: "memory.forgotten",
} as const;

/**
 * The only write path into memory. Each op passes Gate 3 alone; every op that may be written is
 * embedded before anything is stored, so an embedder failure writes and records nothing. Then each
 * op is applied in order and records one `memory_ops` row, one audit row and, when written or
 * forgotten, its domain event. A denied op does not stop the others.
 */
export class MemoryWriter implements IMemoryWriter {
  private readonly clock: IClock;
  private readonly ids: IIdGenerator;

  constructor(private readonly deps: MemoryWriterDeps) {
    this.clock = deps.clock;
    this.ids = deps.ids;
  }

  async apply(ops: readonly MemoryOp[], envelope: Envelope): Promise<readonly MemoryOpResult[]> {
    const checked = await this.embed(await Promise.all(ops.map((op) => this.check(op, envelope))));
    return checked.reduce<Promise<readonly MemoryOpResult[]>>(
      async (done, item) => [...(await done), await this.applyOne(item, envelope)],
      Promise.resolve([]),
    );
  }

  private async check(op: MemoryOp, envelope: Envelope): Promise<Checked> {
    const content = op.op === "forget" ? "" : op.memory.content;
    const verdict = await this.deps.gate3.check({ gate: 3, envelope, content, memoryOp: op });
    const denied = deniedReason(verdict);
    if (denied) return { op, denied };
    return { op, content: verdict.action === "redact" ? verdict.content : content, vectors: [] };
  }

  /** Embeds the content of every allowed add and supersede, one batch per write version. */
  private async embed(checked: readonly Checked[]): Promise<readonly Checked[]> {
    const toEmbed = checked.flatMap((c, i) =>
      c.denied === undefined && c.op.op !== "forget" ? [i] : [],
    );
    if (toEmbed.length === 0) return checked;
    const texts = toEmbed.map((i) => contentOf(checked[i]!));
    const versions = await this.writeVersions();
    const batches = await Promise.all(versions.map((v) => this.deps.embedder.embed(texts, v)));
    return checked.map((c, i) => {
      const at = toEmbed.indexOf(i);
      if (at < 0 || c.denied !== undefined) return c;
      return {
        ...c,
        vectors: versions.map((version, v) => ({ version, embedding: batches[v]![at]! })),
      };
    });
  }

  private async writeVersions(): Promise<readonly EmbeddingVersion[]> {
    const active = await this.deps.repo.getActiveVersion();
    const wanted = this.deps.wantedVersion;
    if (!active || embeddingVersionKey(active) === embeddingVersionKey(wanted)) return [wanted];
    return [active, wanted];
  }

  private async applyOne(item: Checked, envelope: Envelope): Promise<MemoryOpResult> {
    const now = this.clock.now().toISOString();
    const outcome = await this.execute(item, envelope, now);
    await this.announce(item.op, outcome, envelope, now);
    return outcome.result;
  }

  /** Stores the op and its `memory_ops` row together (one transaction), so a crash never leaves one without the other. */
  private async execute(item: Checked, envelope: Envelope, now: string): Promise<Outcome> {
    const { op } = item;
    const targetId = op.op === "add" ? null : op.targetId;
    if (item.denied !== undefined) {
      const raw = op.op === "forget" ? null : await sha256Hex(op.memory.content);
      return this.deny(op, envelope, now, denied(item.denied, targetId, raw));
    }
    if (op.op === "forget") return this.forget(op, envelope, now);
    if (op.op === "supersede") {
      const target = await this.deps.repo.findById(envelope.userId, op.targetId);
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
    await this.deps.repo.insertWithVectors(memory, item.vectors, {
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
    const target = await this.deps.repo.findById(envelope.userId, targetId);
    if (!target) return this.deny(op, envelope, now, denied(MEMORY_NOT_FOUND, targetId, null));
    const outcome: Outcome = {
      result: { status: "forgotten", memoryId: targetId },
      memoryId: targetId,
      contentHash: await sha256Hex(target.content),
    };
    const deleted = await this.deps.repo.hardDelete(
      envelope.userId,
      targetId,
      this.opRecord(op, outcome, envelope, now),
    );
    return deleted
      ? outcome
      : this.deny(op, envelope, now, denied(MEMORY_NOT_FOUND, targetId, null));
  }

  /** A denied op changes no Memory, so its row is appended alone. */
  private async deny(
    op: MemoryOp,
    envelope: Envelope,
    now: string,
    outcome: Outcome,
  ): Promise<Outcome> {
    await this.deps.repo.appendOp(this.opRecord(op, outcome, envelope, now));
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
      expiresAt: this.deps.ttl.expiresAt(memory, now),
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

  /** One audit row (hashes only) and the domain event of a written or forgotten Memory. */
  private async announce(
    op: MemoryOp,
    outcome: Outcome,
    envelope: Envelope,
    now: string,
  ): Promise<void> {
    const { result, memoryId, contentHash } = outcome;
    const payloadHash = await sha256Hex(
      canonicalJson({ op: op.op, memoryId, verdict: result.status, contentHash }),
    );
    await this.deps.audit.append({
      envelope,
      action: AUDIT_ACTION[result.status],
      payloadHash,
      occurredAt: now,
    });
    if (result.status === "written")
      await this.publish("memory.written", result.memory.id, envelope, now);
    if (result.status === "forgotten")
      await this.publish("memory.forgotten", result.memoryId, envelope, now);
  }

  private async publish(
    type: "memory.written" | "memory.forgotten",
    memoryId: string,
    envelope: Envelope,
    now: string,
  ) {
    await this.deps.events.publish({ type, envelope, occurredAt: now, payload: { memoryId } });
  }
}

function deniedReason(verdict: GuardVerdict): string | undefined {
  return verdict.action === "deny" || verdict.action === "ask" ? verdict.reason : undefined;
}

function contentOf(item: Checked): string {
  return item.denied === undefined ? item.content : "";
}

function denied(reason: string, memoryId: string | null, contentHash: string | null): Outcome {
  return { result: { status: "denied", reason }, memoryId, contentHash };
}
