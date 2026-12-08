import type {
  Affect,
  Feedback,
  IAffectRepository,
  IFeedbackRepository,
  IReflectionRunRepository,
  ReflectionRun,
  ReflectionRunOutcome,
} from "@june/core";

import { NEUTRAL_MOOD, NEUTRAL_RAPPORT, NEUTRAL_TRUST } from "@june/core";

/** In-memory fake of the Feedback repository, for unit tests and hard Evals. */
export class InMemoryFeedbackRepository implements IFeedbackRepository {
  private records: readonly Feedback[] = [];

  async insert(feedback: Feedback): Promise<void> {
    if (!feedback.userId) throw new Error("feedback needs a user_id");
    this.records = [...this.records, feedback];
  }

  async listByTurn(userId: string, turnId: string): Promise<readonly Feedback[]> {
    return this.records.filter((f) => f.userId === userId && f.turnId === turnId);
  }

  async listSince(userId: string, since: string): Promise<readonly Feedback[]> {
    return this.records
      .filter((f) => f.userId === userId && f.createdAt >= since)
      .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async deleteByUser(userId: string): Promise<number> {
    const before = this.records.length;
    this.records = this.records.filter((f) => f.userId !== userId);
    return before - this.records.length;
  }
}

/** In-memory fake of the Affect repository, for unit tests and hard Evals. */
export class InMemoryAffectRepository implements IAffectRepository {
  private records: readonly Affect[] = [];
  private cycleKeys: ReadonlyMap<string, string> = new Map();

  async get(userId: string): Promise<Affect | null> {
    return this.records.find((a) => a.userId === userId) ?? null;
  }

  async save(affect: Affect): Promise<void> {
    if (!affect.userId) throw new Error("affect needs a user_id");
    this.records = [...this.records.filter((a) => a.userId !== affect.userId), affect];
  }

  async moveRapport(userId: string, step: number, cycleKey: string, at: string): Promise<boolean> {
    if (this.cycleKeys.get(userId) === cycleKey) return false;
    const base: Affect = this.records.find((a) => a.userId === userId) ?? {
      userId,
      rapport: NEUTRAL_RAPPORT,
      trust: NEUTRAL_TRUST,
      mood: NEUTRAL_MOOD,
      moodAt: at,
      causeTurnIds: [],
      updatedAt: at,
    };
    await this.save({ ...base, rapport: Math.min(1, Math.max(0, base.rapport + step)), updatedAt: at });
    this.cycleKeys = new Map([...this.cycleKeys, [userId, cycleKey]]);
    return true;
  }

  async delete(userId: string): Promise<boolean> {
    this.cycleKeys = new Map([...this.cycleKeys].filter(([id]) => id !== userId));
    const found = this.records.some((a) => a.userId === userId);
    this.records = this.records.filter((a) => a.userId !== userId);
    return found;
  }
}

/** In-memory fake of the Reflection run repository, for unit tests and hard Evals. */
export class InMemoryReflectionRunRepository implements IReflectionRunRepository {
  private records: readonly ReflectionRun[] = [];

  async start(run: ReflectionRun): Promise<boolean> {
    if (!run.userId) throw new Error("reflection run needs a user_id");
    if (this.records.some((r) => r.userId === run.userId && r.key === run.key)) return false;
    this.records = [...this.records, run];
    return true;
  }

  async findByKey(userId: string, key: string): Promise<ReflectionRun | null> {
    return this.records.find((r) => r.userId === userId && r.key === key) ?? null;
  }

  async findById(userId: string, id: string): Promise<ReflectionRun | null> {
    return this.records.find((r) => r.userId === userId && r.id === id) ?? null;
  }

  async listByUser(userId: string): Promise<readonly ReflectionRun[]> {
    return this.records
      .filter((r) => r.userId === userId)
      .toReversed()
      .toSorted((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  async finish(userId: string, id: string, outcome: ReflectionRunOutcome): Promise<boolean> {
    const target = this.records.find((r) => r.userId === userId && r.id === id);
    if (!target || target.status !== "running") return false;
    this.records = this.records.map((r) => (r === target ? { ...r, ...outcome } : r));
    return true;
  }
}
