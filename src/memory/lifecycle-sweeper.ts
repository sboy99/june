import { cosineSimilarity, sha256Hex } from "@june/core";
import type {
  IClock,
  IIdGenerator,
  ILeaseLock,
  IMemoryRepository,
  Memory,
  MemoryOpRecord,
  MemoryWithVector,
} from "@june/core";

/** Cosine similarity at or above which two live Memories of one kind count as near-duplicates. */
export const DUPLICATE_SIMILARITY = 0.95;

/** The per-user sweep lock; one Lifecycle sweep at a time per user. */
export const lifecycleLockName = (userId: string): string => `lifecycle:${userId}`;

/** The trace id on the audit rows of a sweep run at `at`. */
export const lifecycleTraceId = (at: string): string => `lifecycle:${at}`;

/** Another sweep of the same user (or a lock it also needs) is held; the caller retries later. */
export class LifecycleBusy extends Error {
  constructor() {
    super("another Lifecycle sweep or Reflection holds this user's lock");
    this.name = "LifecycleBusy";
  }
}

export interface LifecycleSweeperDeps {
  readonly repo: Pick<
    IMemoryRepository,
    "listExpired" | "listLiveWithVectors" | "markSuperseded" | "hardDelete" | "getActiveVersion"
  >;
  readonly lock: ILeaseLock;
  /** Locks held besides the sweep's own, so it never overlaps the work they guard (the user's Reflection). */
  readonly alsoHold?: (userId: string) => readonly string[];
  /** Cosine similarity that makes a near-duplicate. Defaults to `DUPLICATE_SIMILARITY`. */
  readonly duplicateSimilarity?: number;
  readonly clock: IClock;
  readonly ids: IIdGenerator;
}

/** An expired Memory that is (or would be) forgotten. Ids and times only, never content. */
export interface ExpiredEntry {
  readonly memoryId: string;
  readonly expiresAt: string;
}

/** An older near-duplicate that is (or would be) superseded by a newer Memory. */
export interface SupersededEntry {
  readonly memoryId: string;
  readonly keptId: string;
  readonly similarity: number;
}

/** What a sweep changes. A dry run reports exactly what an applied sweep does. */
export interface LifecycleReport {
  readonly userId: string;
  /** The instant expiry was judged at. */
  readonly at: string;
  readonly expired: readonly ExpiredEntry[];
  readonly superseded: readonly SupersededEntry[];
}

export interface SweepResult {
  readonly report: LifecycleReport;
  /** False for a dry run: nothing was changed. */
  readonly applied: boolean;
}

export interface SweepOptions {
  readonly dryRun: boolean;
}

/** Newest first; the id breaks ties so the plan is deterministic. */
const newestFirst = (a: MemoryWithVector, b: MemoryWithVector): number =>
  b.memory.createdAt.localeCompare(a.memory.createdAt) || b.memory.id.localeCompare(a.memory.id);

/**
 * The nightly Lifecycle sweep for one user (D7, ADR-0007). It plans first, then applies the plan, so
 * the dry-run report is the applied report. Only expired Memories are hard-deleted; a near-duplicate
 * is linked to its newer twin (never deleted), and stored Importance is never touched. The sweep
 * holds `lifecycle:<user>` plus any `alsoHold` locks and throws `LifecycleBusy` when one is taken.
 */
export class LifecycleSweeper {
  private readonly clock: IClock;
  private readonly ids: IIdGenerator;
  private readonly threshold: number;

  constructor(private readonly deps: LifecycleSweeperDeps) {
    this.clock = deps.clock;
    this.ids = deps.ids;
    this.threshold = deps.duplicateSimilarity ?? DUPLICATE_SIMILARITY;
  }

  public async sweep(userId: string, { dryRun }: SweepOptions): Promise<SweepResult> {
    const held = await this.acquire(userId);
    try {
      const at = this.clock.now().toISOString();
      const expired = await this.deps.repo.listExpired(userId, at);
      const superseded = await this.findDuplicates(userId, at);
      const report: LifecycleReport = {
        userId,
        at,
        expired: expired.map((m) => ({ memoryId: m.id, expiresAt: m.expiresAt! })),
        superseded,
      };
      if (!dryRun) await this.apply(report, expired);
      return { report, applied: !dryRun };
    } finally {
      await this.releaseAll(held);
    }
  }

  private async acquire(userId: string): Promise<readonly string[]> {
    const names = [lifecycleLockName(userId), ...(this.deps.alsoHold?.(userId) ?? [])];
    const held: string[] = [];
    for (const name of names) {
      if (!(await this.deps.lock.tryAcquire(name))) {
        await this.releaseAll(held);
        throw new LifecycleBusy();
      }
      held.push(name);
    }
    return held;
  }

  private async releaseAll(names: readonly string[]): Promise<void> {
    for (const name of names) await this.deps.lock.release(name);
  }

  /** Walks live Memories newest first: one that matches an already-kept Memory of its kind is superseded by it. */
  private async findDuplicates(userId: string, now: string): Promise<readonly SupersededEntry[]> {
    const version = await this.deps.repo.getActiveVersion();
    if (!version) return [];
    const live = [...(await this.deps.repo.listLiveWithVectors(userId, now, version))].sort(
      newestFirst,
    );
    return live.reduce<{
      readonly kept: readonly MemoryWithVector[];
      readonly superseded: readonly SupersededEntry[];
    }>(
      ({ kept, superseded }, candidate) => {
        const twin = this.mostSimilar(candidate, kept);
        if (twin && twin.similarity >= this.threshold) {
          return {
            kept,
            superseded: [
              ...superseded,
              { memoryId: candidate.memory.id, keptId: twin.keptId, similarity: twin.similarity },
            ],
          };
        }
        return { kept: [...kept, candidate], superseded };
      },
      { kept: [], superseded: [] },
    ).superseded;
  }

  private mostSimilar(
    candidate: MemoryWithVector,
    kept: readonly MemoryWithVector[],
  ): { keptId: string; similarity: number } | null {
    return kept
      .filter((other) => other.memory.kind === candidate.memory.kind)
      .map((other) => ({
        keptId: other.memory.id,
        similarity: cosineSimilarity(candidate.embedding, other.embedding),
      }))
      .reduce<{ keptId: string; similarity: number } | null>(
        (best, entry) => (!best || entry.similarity > best.similarity ? entry : best),
        null,
      );
  }

  private async apply(report: LifecycleReport, expired: readonly Memory[]): Promise<void> {
    const { userId, at } = report;
    for (const memory of expired) {
      await this.deps.repo.hardDelete(userId, memory.id, await this.forgetRecord(memory, at));
    }
    for (const entry of report.superseded) {
      await this.deps.repo.markSuperseded(userId, entry.memoryId, entry.keptId);
    }
  }

  /** The audit row of a forget: who, what and when, and only a hash of the content. */
  private async forgetRecord(memory: Memory, at: string): Promise<MemoryOpRecord> {
    return {
      id: this.ids.next(),
      userId: memory.userId,
      memoryId: memory.id,
      op: "forget",
      verdict: "forgotten",
      reason: "expired",
      source: "lifecycle",
      contentHash: await sha256Hex(memory.content),
      traceId: lifecycleTraceId(at),
      opKey: null,
      createdAt: at,
    };
  }
}
