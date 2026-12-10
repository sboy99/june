import type { Envelope, IMemoryAdmin, IMemoryRepository, IUserDataSource } from "@june/core";

export interface MemoryUserDataSourceDeps {
  /** Delete goes through `forgetAll`, so each Memory, vector and keyword entry leaves by the Forget path. */
  readonly admin: Pick<IMemoryAdmin, "forgetAll">;
  readonly repo: Pick<IMemoryRepository, "listAll" | "listOps" | "deleteOps">;
  /** The envelope the Forget ops are audited under; the composition root builds it. */
  readonly envelope: (userId: string) => Envelope;
}

/** A user's Memories (`memories`, with their vector and keyword rows) and `memory_ops`. */
export class MemoryUserDataSource implements IUserDataSource {
  readonly name = "memories";
  readonly tables = ["memories", "memory_ops"] as const;

  constructor(private readonly deps: MemoryUserDataSourceDeps) {}

  /** Every Memory row (live, expired, superseded) and op. Embeddings are never part of it. */
  public async export(userId: string): Promise<{ memories: unknown; memory_ops: unknown }> {
    const [memories, ops] = await Promise.all([
      this.deps.repo.listAll(userId),
      this.deps.repo.listOps(userId),
    ]);
    return { memories, memory_ops: ops };
  }

  public async delete(userId: string): Promise<number> {
    const forgotten = await this.deps.admin.forgetAll(this.deps.envelope(userId));
    const left = await this.deps.repo.listAll(userId);
    if (left.length > 0) throw new Error(`${left.length} Memory row(s) survived the forget`);
    return forgotten + (await this.deps.repo.deleteOps(userId));
  }
}
