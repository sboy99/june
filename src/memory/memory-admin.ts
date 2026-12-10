import type {
  Envelope,
  IClock,
  IMemoryAdmin,
  IMemoryRepository,
  IMemoryWriter,
  Memory,
  MemoryKind,
} from "@june/core";

import { MEMORY_NOT_FOUND } from "./memory-writer/index.ts";

/** The Memory is unknown or belongs to another user; the API answers 404 for both. */
export class MemoryNotFound extends Error {
  constructor(readonly memoryId: string) {
    super(MEMORY_NOT_FOUND);
    this.name = "MemoryNotFound";
  }
}

export interface MemoryAdminDeps {
  readonly repo: IMemoryRepository;
  /** Forget goes through the writer, so it is checked and recorded like any other op. */
  readonly writer: IMemoryWriter;
  readonly clock: IClock;
}

/** What the user sees and deletes (design rule 9): live Memories, and Forget with source `user`. */
export class MemoryAdmin implements IMemoryAdmin {
  private readonly clock: IClock;

  constructor(private readonly deps: MemoryAdminDeps) {
    this.clock = deps.clock;
  }

  public list(envelope: Envelope, kind?: MemoryKind): Promise<readonly Memory[]> {
    return this.deps.repo.listLive(envelope.userId, this.clock.now().toISOString(), kind);
  }

  public async forgetAll(envelope: Envelope): Promise<number> {
    const now = this.clock.now().toISOString();
    const { userId } = envelope;
    const [live, expired] = await Promise.all([
      this.deps.repo.listLive(userId, now),
      this.deps.repo.listExpired(userId, now),
    ]);
    const heads = [...live, ...expired];
    for (const { id } of heads) await this.forget(id, envelope);
    return heads.length;
  }

  public async forget(memoryId: string, envelope: Envelope): Promise<void> {
    const provenance = { source: "user", turnId: null, traceId: envelope.traceId } as const;
    const [result] = await this.deps.writer.apply(
      [{ op: "forget", targetId: memoryId, provenance }],
      envelope,
    );
    if (result?.status === "forgotten") return;
    if (result?.status === "denied" && result.reason !== MEMORY_NOT_FOUND)
      throw new Error(result.reason);
    throw new MemoryNotFound(memoryId);
  }
}
