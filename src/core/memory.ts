import type { Envelope } from "./envelope.ts";

export type MemoryKind = "procedural" | "semantic" | "episodic";

export interface Memory {
  readonly id: string;
  readonly userId: string;
  readonly kind: MemoryKind;
  readonly content: string;
  readonly provenance: string;
  readonly confidence: number;
  readonly embeddingVersion: string;
  readonly createdAt: string;
  readonly expiresAt: string | null;
}

export interface NewMemory {
  readonly kind: MemoryKind;
  readonly content: string;
  readonly provenance: string;
  readonly confidence: number;
  readonly expiresAt?: string | null;
}

export interface MemoryQuery {
  readonly text: string;
  readonly kinds?: readonly MemoryKind[];
  readonly limit: number;
}

export interface MemoryHit {
  readonly memory: Memory;
  readonly score: number;
}

/** Read side: used by the Context Builder. */
export interface IMemoryReader {
  recall(query: MemoryQuery, envelope: Envelope): Promise<readonly MemoryHit[]>;
}

/** Write side: reached only through Gate 3. */
export interface IMemoryWriter {
  add(memory: NewMemory, envelope: Envelope): Promise<Memory>;
  supersede(memoryId: string, memory: NewMemory, envelope: Envelope): Promise<Memory>;
}

/** Visible and deletable memories (design rule 9). */
export interface IMemoryAdmin {
  list(envelope: Envelope): Promise<readonly Memory[]>;
  forget(memoryId: string, envelope: Envelope): Promise<void>;
  pruneExpired(envelope: Envelope): Promise<number>;
}

/** Storage behind memory, scoped by `userId`. */
export interface IMemoryRepository {
  insert(memory: Memory): Promise<void>;
  findById(userId: string, memoryId: string): Promise<Memory | null>;
  listByUser(userId: string): Promise<readonly Memory[]>;
  search(userId: string, query: MemoryQuery): Promise<readonly MemoryHit[]>;
  delete(userId: string, memoryId: string): Promise<void>;
}
