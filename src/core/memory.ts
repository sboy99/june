import type { EmbeddingVersion } from "./embedding.ts";
import type { Envelope } from "./envelope.ts";
import type { ITraceSpan } from "./trace.ts";

/** S3 stores two kinds; `procedural` arrives with skills in S6. */
export type MemoryKind = "semantic" | "episodic";

/** Where a Memory came from. */
export type ProvenanceSource = "extraction" | "user" | "reflection";

/** Who an audited Memory op acted for: a Provenance source, or the Lifecycle sweep, which writes no Memory. */
export type MemoryOpSource = ProvenanceSource | "lifecycle";

/** What a Reflection wrote a Memory as; the user model is superseded each cycle. */
export type ReflectionTag = "fact" | "lesson" | "user_model";

export interface Provenance {
  readonly source: ProvenanceSource;
  /** The Turn the Memory was extracted from; required when `source` is `extraction`. */
  readonly turnId: string | null;
  readonly traceId: string;
  /** The Reflection run that wrote it; required when `source` is `reflection`. */
  readonly reflectionRunId?: string | null;
  /** The Turns that support a Reflection Memory; at least one when `source` is `reflection`. */
  readonly supportingTurnIds?: readonly string[];
  /** How a Reflection tagged the Memory (fact, Lesson or user model). */
  readonly reflectionTag?: ReflectionTag | null;
}

/** Immutable: a change is a Supersede (new row, old one linked), never an update. */
export interface Memory {
  readonly id: string;
  readonly userId: string;
  readonly kind: MemoryKind;
  readonly content: string;
  /** 0 to 1. */
  readonly importance: number;
  readonly confidence: number;
  readonly provenance: Provenance;
  /** Id of the Memory that replaced this one; a superseded Memory is never recalled. */
  readonly supersededBy: string | null;
  readonly createdAt: string;
  /** An expired Memory is hidden until the Lifecycle sweep deletes it. */
  readonly expiresAt: string | null;
  /** When Recall last returned it (ISO UTC); null if never. Metadata only: stored Importance never changes. */
  readonly lastRecalledAt: string | null;
}

export interface NewMemory {
  readonly kind: MemoryKind;
  readonly content: string;
  /** 0 to 1. */
  readonly importance: number;
  readonly confidence: number;
  readonly provenance: Provenance;
  readonly expiresAt?: string | null;
}

/**
 * ADD, SUPERSEDE and FORGET. There is no UPDATE. A Forget carries its own Provenance (it has no
 * Memory to carry it), so Gate 3 checks it and `memory_ops.source` records who asked.
 */
export type MemoryOp = (
  | { readonly op: "add"; readonly memory: NewMemory }
  | { readonly op: "supersede"; readonly targetId: string; readonly memory: NewMemory }
  | { readonly op: "forget"; readonly targetId: string; readonly provenance: Provenance }
) & {
  /** Deterministic idempotency key, recorded in `memory_ops.op_key`; a caller that retries skips ops whose key has a row. */
  readonly key?: string;
};

/** The Provenance an op claims: its Memory's, or the Forget's own. */
export function provenanceOf(op: MemoryOp): Provenance {
  return op.op === "forget" ? op.provenance : op.memory.provenance;
}

export type MemoryOpName = MemoryOp["op"];

/** One result per op, in the order the ops were given. */
export type MemoryOpResult =
  | { readonly status: "written"; readonly memory: Memory }
  | { readonly status: "denied"; readonly reason: string }
  | { readonly status: "forgotten"; readonly memoryId: string };

export type MemoryOpVerdict = MemoryOpResult["status"];

/** One `memory_ops` row: append only, never holds content (only its hash). */
export interface MemoryOpRecord {
  readonly id: string;
  readonly userId: string;
  /** Null for a denied add, which never got an id. */
  readonly memoryId: string | null;
  readonly op: MemoryOpName;
  readonly verdict: MemoryOpVerdict;
  readonly reason: string | null;
  readonly source: MemoryOpSource;
  readonly contentHash: string | null;
  readonly traceId: string;
  /** The op's idempotency key, unique per user when set. */
  readonly opKey: string | null;
  readonly createdAt: string;
}

export interface MemoryQuery {
  readonly text: string;
  readonly kinds?: readonly MemoryKind[];
  readonly limit: number;
}

export interface MemoryHit {
  readonly memory: Memory;
  /** The ranking score (relevance, recency and importance, weighted); hits come best first by it. */
  readonly score: number;
  /**
   * Fused relevance of the vector and keyword ranks alone (RRF), 0 to 1: 1 is the top hit of both
   * searches, a hit found by one search only is at most 0.5. The Context Builder's floor compares it.
   */
  readonly relevance: number;
  /**
   * A recent Semantic memory standing in for vector results while the embedder is down. Its rank is
   * not a similarity, so the relevance floor does not apply to it.
   */
  readonly standIn?: boolean;
}

export interface RecallOptions {
  /** The span the `recall` span nests under (the Turn's root). */
  readonly parent?: ITraceSpan;
  /** `relevance`: order by the fused search ranks alone, ignoring recency and importance (Extraction candidates). */
  readonly order?: "ranked" | "relevance";
}

/** Read side: used by the Context Builder. */
export interface IMemoryReader {
  recall(
    query: MemoryQuery,
    envelope: Envelope,
    options?: RecallOptions,
  ): Promise<readonly MemoryHit[]>;
}

/** Write side: every op passes Gate 3 alone; a denied op is recorded and skipped. */
export interface IMemoryWriter {
  apply(
    ops: readonly MemoryOp[],
    envelope: Envelope,
    /** The step the write is, which gets the Gate 3 verdict. */
    span?: ITraceSpan,
  ): Promise<readonly MemoryOpResult[]>;
}

/** Visible and deletable memories (design rule 9). */
export interface IMemoryAdmin {
  /** Live Memories only. */
  list(envelope: Envelope, kind?: MemoryKind): Promise<readonly Memory[]>;
  forget(memoryId: string, envelope: Envelope): Promise<void>;
  /** Forgets every Memory of the user, live or expired, and returns how many heads were forgotten. */
  forgetAll(envelope: Envelope): Promise<number>;
}

/** One embedding of a Memory under one Embedding version. */
export interface MemoryVector {
  readonly version: EmbeddingVersion;
  readonly embedding: Float32Array;
}

/** A Memory with its embedding under one version. */
export interface MemoryWithVector {
  readonly memory: Memory;
  readonly embedding: Float32Array;
}

/** What `insertWithVectors` writes in its transaction besides the row itself. */
export interface AtomicOp {
  readonly supersedes?: string;
  readonly op?: MemoryOpRecord;
  /**
   * The version that was active when the vectors were embedded. Its vector is written only while it
   * still is, checked in the same transaction (a write racing a re-index).
   */
  readonly onlyWhileActive?: EmbeddingVersion;
}

/**
 * Storage behind memory. Rows are per user, so every per-row method takes `userId`.
 * "Live" means not superseded and not expired at `now` (ISO time).
 */
export interface IMemoryRepository {
  /**
   * Writes the row, its vectors and its keyword entry in one transaction. With `supersedes` the old
   * row is linked in the same transaction; with `op` its `memory_ops` row is appended in it too.
   */
  insertWithVectors(
    memory: Memory,
    vectors: readonly MemoryVector[],
    atomic?: AtomicOp,
  ): Promise<void>;
  findById(userId: string, memoryId: string): Promise<Memory | null>;
  /** Links the old row to its replacement. False when the row is not the user's. */
  markSuperseded(userId: string, memoryId: string, supersededBy: string): Promise<boolean>;
  /**
   * Removes the row, every vector and the keyword entry in one transaction, together with every
   * Memory it superseded (transitively), so no predecessor text survives. With `op` its
   * `memory_ops` row is appended in the same transaction. False when not found.
   */
  hardDelete(userId: string, memoryId: string, op?: MemoryOpRecord): Promise<boolean>;
  /** Live Memories with a vector of `version`, nearest first. */
  vectorSearch(
    userId: string,
    vector: Float32Array,
    version: EmbeddingVersion,
    k: number,
    now: string,
  ): Promise<readonly Memory[]>;
  /** Live Memories matching any word of `text`, best match first. */
  keywordSearch(userId: string, text: string, k: number, now: string): Promise<readonly Memory[]>;
  /** Live Memories, newest first. */
  listLive(userId: string, now: string, kind?: MemoryKind): Promise<readonly Memory[]>;
  /** Not-superseded Memories of the user whose expiry is at or before `now`, earliest expiry first (Lifecycle sweep). */
  listExpired(userId: string, now: string): Promise<readonly Memory[]>;
  /** Live Memories of the user that have a vector of `version`, with that vector (Lifecycle sweep). */
  listLiveWithVectors(
    userId: string,
    now: string,
    version: EmbeddingVersion,
  ): Promise<readonly MemoryWithVector[]>;
  /** Records that Recall returned these Memories at `at`. Only the user's own rows change. */
  markRecalled(userId: string, memoryIds: readonly string[], at: string): Promise<void>;
  /** Not-superseded Memories of any user that have no vector of `version` (re-index). */
  listMissingVectors(version: EmbeddingVersion, limit: number): Promise<readonly Memory[]>;
  /** Adds or replaces the vector of one Memory under one version. False when the row is not the user's. */
  putVector(userId: string, memoryId: string, vector: MemoryVector): Promise<boolean>;
  /**
   * `putVector`, only while `vector.version` is the active one, checked in the same transaction as
   * the write. False otherwise too (backfill racing a re-index).
   */
  putActiveVector(userId: string, memoryId: string, vector: MemoryVector): Promise<boolean>;
  /** Removes the vectors of every version except `keep`. */
  deleteVectorsExcept(keep: EmbeddingVersion): Promise<void>;
  getActiveVersion(): Promise<EmbeddingVersion | null>;
  setActiveVersion(version: EmbeddingVersion): Promise<void>;
  /** Appends a `memory_ops` row. */
  appendOp(record: MemoryOpRecord): Promise<void>;
  /** The user's `memory_ops` rows of one trace, in append order (Extraction idempotency). */
  listOpsByTrace(userId: string, traceId: string): Promise<readonly MemoryOpRecord[]>;
  /** Every Memory row of the user, live, expired and superseded, oldest first, without vectors (export). */
  listAll(userId: string): Promise<readonly Memory[]>;
  /** Every `memory_ops` row of the user in append order (export). */
  listOps(userId: string): Promise<readonly MemoryOpRecord[]>;
  /** User delete only: removes the user's `memory_ops` rows, the one exception to append-only. Returns how many. */
  deleteOps(userId: string): Promise<number>;
}
