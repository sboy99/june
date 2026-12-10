import { HALF_LIFE_BASE, isoAt } from "@june/core";
import type {
  Affect,
  AffectConfig,
  FeedbackKind,
  IAffectRepository,
  IClock,
  IToneSource,
} from "@june/core";

import { toneHintFor } from "./tone-hint.ts";

const HOUR_MS = 3_600_000;

export interface AffectTrackerDeps {
  readonly affect: IAffectRepository;
  readonly config: AffectConfig;
  readonly clock: IClock;
}

/**
 * Affect state per user. Mood decays toward 0 on read with the configured half-life; the stored mood
 * stays as last set. Feedback applies small fixed deltas. Changes tone only (a hint in the Context
 * builder); Gate 2 and the Policy never see it.
 */
export class AffectTracker implements IToneSource {
  private readonly clock: IClock;

  constructor(private readonly deps: AffectTrackerDeps) {
    this.clock = deps.clock;
  }

  /** The user's Affect with mood as of now; null when there is none. */
  public async current(userId: string): Promise<Affect | null> {
    const stored = await this.deps.affect.get(userId);
    return stored ? { ...stored, mood: this.decayedMood(stored) } : null;
  }

  /** Applies the kind's deltas to the decayed state and stores the cause Turn, atomically. */
  public applyFeedback(userId: string, kind: FeedbackKind, turnId: string): Promise<Affect> {
    const { trust, mood } = this.deps.config.deltas[kind];
    return this.deps.affect.applyFeedback(userId, {
      trustDelta: trust,
      moodDelta: mood,
      moodHalfLifeHours: this.deps.config.moodHalfLifeHours,
      turnId,
      at: this.clock.now().toISOString(),
    });
  }

  /** Removes the user's Affect. False when there was none. */
  public reset(userId: string): Promise<boolean> {
    return this.deps.affect.delete(userId);
  }

  public async toneHint(userId: string): Promise<string | null> {
    return toneHintFor(await this.current(userId));
  }

  private decayedMood(affect: Affect): number {
    const elapsedMs = Math.max(0, this.clock.now().getTime() - Date.parse(affect.moodAt));
    const halfLivesElapsed = elapsedMs / (this.deps.config.moodHalfLifeHours * HOUR_MS);
    return affect.mood * HALF_LIFE_BASE ** halfLivesElapsed;
  }
}
