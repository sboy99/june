import { HALF_LIFE_BASE, isoAt, NEUTRAL_MOOD, NEUTRAL_RAPPORT, NEUTRAL_TRUST } from "@june/core";
import type { Affect, FeedbackKind, IAffectRepository, IToneSource } from "@june/core";
import type { AffectConfig } from "@june/config";
import { toneHintFor } from "./tone-hint.ts";

const HOUR_MS = 3_600_000;

export interface AffectTrackerDeps {
  readonly affect: IAffectRepository;
  readonly config: AffectConfig;
  readonly clock?: () => number;
}

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

/**
 * Affect state per user. Mood decays toward 0 on read with the configured half-life; the stored mood
 * stays as last set. Feedback applies small fixed deltas. Changes tone only (a hint in the Context
 * builder); Gate 2 and the Policy never see it.
 */
export class AffectTracker implements IToneSource {
  private readonly clock: () => number;

  constructor(private readonly deps: AffectTrackerDeps) {
    this.clock = deps.clock ?? Date.now;
  }

  /** The user's Affect with mood as of now; null when there is none. */
  async current(userId: string): Promise<Affect | null> {
    const stored = await this.deps.affect.get(userId);
    return stored ? { ...stored, mood: this.decayedMood(stored) } : null;
  }

  /** Applies the kind's deltas to the decayed state and stores the cause Turn. */
  async applyFeedback(userId: string, kind: FeedbackKind, turnId: string): Promise<Affect> {
    const base = (await this.current(userId)) ?? this.neutral(userId);
    const delta = this.deps.config.deltas[kind];
    const now = isoAt(this.clock());
    const next: Affect = {
      ...base,
      trust: clamp(base.trust + delta.trust, 0, 1),
      mood: clamp(base.mood + delta.mood, -1, 1),
      moodAt: now,
      causeTurnIds: [turnId],
      updatedAt: now,
    };
    await this.deps.affect.save(next);
    return next;
  }

  /** Removes the user's Affect. False when there was none. */
  reset(userId: string): Promise<boolean> {
    return this.deps.affect.delete(userId);
  }

  async toneHint(userId: string): Promise<string | null> {
    return toneHintFor(await this.current(userId));
  }

  private neutral(userId: string): Affect {
    const now = isoAt(this.clock());
    return { userId, rapport: NEUTRAL_RAPPORT, trust: NEUTRAL_TRUST, mood: NEUTRAL_MOOD, moodAt: now, causeTurnIds: [], updatedAt: now };
  }

  private decayedMood(affect: Affect): number {
    const elapsedMs = Math.max(0, this.clock() - Date.parse(affect.moodAt));
    const halfLivesElapsed = elapsedMs / (this.deps.config.moodHalfLifeHours * HOUR_MS);
    return affect.mood * HALF_LIFE_BASE ** halfLivesElapsed;
  }
}
