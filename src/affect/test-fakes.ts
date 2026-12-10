import { HALF_LIFE_BASE, neutralAffect } from "@june/core";
import type {
  Affect,
  AffectConfig,
  AffectFeedbackChange,
  Feedback,
  IAffectRepository,
  IFeedbackRepository,
} from "@june/core";

const MS_PER_HOUR = 3_600_000;

/** The default tuning, restated here because modules may not import `@june/config`. */
export const TEST_AFFECT_CONFIG: AffectConfig = {
  moodHalfLifeHours: 6,
  rapportDelta: 0.02,
  deltas: {
    thumbs_up: { trust: 0.02, mood: 0.2 },
    thumbs_down: { trust: -0.02, mood: -0.2 },
    correction: { trust: -0.05, mood: 0 },
    re_ask: { trust: 0, mood: -0.1 },
    abandon: { trust: 0, mood: -0.1 },
  },
};

/** Minimal in-test Affect repository (modules may not import `@june/store`). */
export class FakeAffectRepository implements IAffectRepository {
  rows: readonly Affect[] = [];
  public async get(userId: string) {
    return this.rows.find((a) => a.userId === userId) ?? null;
  }
  public async save(affect: Affect) {
    this.rows = [...this.rows.filter((a) => a.userId !== affect.userId), affect];
  }
  public async delete(userId: string) {
    const found = this.rows.some((a) => a.userId === userId);
    this.rows = this.rows.filter((a) => a.userId !== userId);
    return found;
  }
  public async applyFeedback(userId: string, change: AffectFeedbackChange): Promise<Affect> {
    const base = (await this.get(userId)) ?? neutralAffect(userId, change.at);
    const hours = Math.max(0, Date.parse(change.at) - Date.parse(base.moodAt)) / MS_PER_HOUR;
    const next: Affect = {
      ...base,
      trust: Math.min(1, Math.max(0, base.trust + change.trustDelta)),
      mood: Math.min(
        1,
        Math.max(
          -1,
          base.mood * HALF_LIFE_BASE ** (hours / change.moodHalfLifeHours) + change.moodDelta,
        ),
      ),
      moodAt: change.at,
      causeTurnIds: [change.turnId],
      updatedAt: change.at,
    };
    await this.save(next);
    return next;
  }
  public async moveRapport(): Promise<boolean> {
    throw new Error("not used by the Affect module");
  }
}

/** Minimal in-test Feedback repository. */
export class FakeFeedbackRepository implements IFeedbackRepository {
  rows: readonly Feedback[] = [];
  public async insert(feedback: Feedback) {
    this.rows = [...this.rows, feedback];
  }
  public async listByTurn(userId: string, turnId: string) {
    return this.rows.filter((f) => f.userId === userId && f.turnId === turnId);
  }
  public async listSince(userId: string, since: string) {
    return this.rows.filter((f) => f.userId === userId && f.createdAt >= since);
  }
  public async deleteByUser(userId: string) {
    const before = this.rows.length;
    this.rows = this.rows.filter((f) => f.userId !== userId);
    return before - this.rows.length;
  }
}
