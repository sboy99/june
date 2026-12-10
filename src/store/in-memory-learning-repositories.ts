import type {
  Affect,
  AffectFeedbackChange,
  Feedback,
  IAffectRepository,
  IFeedbackRepository,
  IReflectionRunRepository,
  ReflectionRun,
  ReflectionRunOutcome,
} from "@june/core";
import { HALF_LIFE_BASE, neutralAffect } from "@june/core";
const MS_PER_HOUR = 3_600_000;

/** In-memory fake of the Feedback repository, for unit tests and hard Evals. */
export class InMemoryFeedbackRepository implements IFeedbackRepository {
  private records: readonly Feedback[] = [];

  public async insert(feedback: Feedback): Promise<void> {
    if (!feedback.userId) throw new Error("feedback needs a user_id");
    this.records = [...this.records, feedback];
  }

  public async listByTurn(userId: string, turnId: string): Promise<readonly Feedback[]> {
    return this.records.filter((f) => f.userId === userId && f.turnId === turnId);
  }

  public async listSince(userId: string, since: string): Promise<readonly Feedback[]> {
    return this.records
      .filter((f) => f.userId === userId && f.createdAt >= since)
      .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  public async deleteByUser(userId: string): Promise<number> {
    const before = this.records.length;
    this.records = this.records.filter((f) => f.userId !== userId);
    return before - this.records.length;
  }
}

/** In-memory fake of the Affect repository, for unit tests and hard Evals. */
export class InMemoryAffectRepository implements IAffectRepository {
  private records: readonly Affect[] = [];
  private cycleKeys: ReadonlyMap<string, string> = new Map();

  public async get(userId: string): Promise<Affect | null> {
    return this.records.find((a) => a.userId === userId) ?? null;
  }

  public async save(affect: Affect): Promise<void> {
    if (!affect.userId) throw new Error("affect needs a user_id");
    this.records = [...this.records.filter((a) => a.userId !== affect.userId), affect];
  }

  public async applyFeedback(userId: string, change: AffectFeedbackChange): Promise<Affect> {
    const { trustDelta, moodDelta, moodHalfLifeHours, turnId, at } = change;
    const base = this.records.find((a) => a.userId === userId) ?? neutralAffect(userId, at);
    const elapsedHours = Math.max(0, Date.parse(at) - Date.parse(base.moodAt)) / MS_PER_HOUR;
    const decayedMood = base.mood * HALF_LIFE_BASE ** (elapsedHours / moodHalfLifeHours);
    const next: Affect = {
      ...base,
      trust: Math.min(1, Math.max(0, base.trust + trustDelta)),
      mood: Math.min(1, Math.max(-1, decayedMood + moodDelta)),
      moodAt: at,
      causeTurnIds: [turnId],
      updatedAt: at,
    };
    await this.save(next);
    return next;
  }

  public async moveRapport(
    userId: string,
    step: number,
    cycleKey: string,
    at: string,
  ): Promise<boolean> {
    if (this.cycleKeys.get(userId) === cycleKey) return false;
    const base = this.records.find((a) => a.userId === userId) ?? neutralAffect(userId, at);
    await this.save({
      ...base,
      rapport: Math.min(1, Math.max(0, base.rapport + step)),
      updatedAt: at,
    });
    this.cycleKeys = new Map([...this.cycleKeys, [userId, cycleKey]]);
    return true;
  }

  public async delete(userId: string): Promise<boolean> {
    this.cycleKeys = new Map([...this.cycleKeys].filter(([id]) => id !== userId));
    const found = this.records.some((a) => a.userId === userId);
    this.records = this.records.filter((a) => a.userId !== userId);
    return found;
  }
}

/** In-memory fake of the Reflection run repository, for unit tests and hard Evals. */
export class InMemoryReflectionRunRepository implements IReflectionRunRepository {
  private records: readonly ReflectionRun[] = [];

  public async start(run: ReflectionRun): Promise<boolean> {
    if (!run.userId) throw new Error("reflection run needs a user_id");
    if (this.records.some((r) => r.userId === run.userId && r.key === run.key)) return false;
    this.records = [...this.records, run];
    return true;
  }

  public async findByKey(userId: string, key: string): Promise<ReflectionRun | null> {
    return this.records.find((r) => r.userId === userId && r.key === key) ?? null;
  }

  public async findById(userId: string, id: string): Promise<ReflectionRun | null> {
    return this.records.find((r) => r.userId === userId && r.id === id) ?? null;
  }

  public async listByUser(userId: string): Promise<readonly ReflectionRun[]> {
    return this.records
      .filter((r) => r.userId === userId)
      .toReversed()
      .toSorted((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  public async finish(userId: string, id: string, outcome: ReflectionRunOutcome): Promise<boolean> {
    const target = this.records.find((r) => r.userId === userId && r.id === id);
    if (!target || target.status !== "running") return false;
    this.records = this.records.map((r) => (r === target ? { ...r, ...outcome } : r));
    return true;
  }
}
