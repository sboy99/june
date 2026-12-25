import type {
  IAuditLog,
  IClock,
  IEventBus,
  IGuard,
  IIdGenerator,
  IMemoryRepository,
  MemoryOp,
  MemoryOpResult,
} from "@june/core";

import type { DocumentEmbedding, MemoryIndex } from "../memory-index";
import type { TtlPolicy } from "../ttl-policy.ts";

/** The reason for a Supersede or Forget whose target is unknown, another user's, or already superseded. */
export const MEMORY_NOT_FOUND = "Memory not found.";

export interface MemoryWriterDeps {
  readonly repo: IMemoryRepository;
  /** Gate 3. It returns a verdict only; this writer records every verdict. */
  readonly gate3: IGuard;
  /** Embeds and stores new Memories; an embedder outage never fails a write. */
  readonly index: Pick<MemoryIndex, "embed" | "add">;
  readonly ttl: TtlPolicy;
  readonly audit: IAuditLog;
  readonly events: IEventBus;
  readonly clock: IClock;
  /** Memory ids; `memory_ops` rows always get a random UUID. */
  readonly ids: IIdGenerator;
}

/** An op after Gate 3: denied, or allowed with the (possibly redacted) content to store. */
export type Checked =
  | { readonly op: MemoryOp; readonly denied: string }
  | {
      readonly op: MemoryOp;
      readonly denied?: undefined;
      readonly content: string;
      readonly embedding: DocumentEmbedding;
    };

/** What applying one op did: the result plus what its `memory_ops` and audit rows record. */
export interface Outcome {
  readonly result: MemoryOpResult;
  readonly memoryId: string | null;
  readonly contentHash: string | null;
}
