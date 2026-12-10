import type { AffectTracker } from "@june/affect";
import type { Affect } from "@june/core";

export interface AffectDeps {
  readonly affect: Pick<AffectTracker, "current" | "reset">;
  /** The single configured user (`JUNE_USER_ID`). */
  readonly userId: string;
}

/** What the viewer shows: the three levels (mood as of now) and what moved them last. */
export interface AffectView {
  readonly rapport: number;
  readonly trust: number;
  readonly mood: number;
  readonly causeTurnIds: readonly string[];
  readonly updatedAt: string;
}

const toView = ({ rapport, trust, mood, causeTurnIds, updatedAt }: Affect): AffectView => ({
  rapport,
  trust,
  mood,
  causeTurnIds,
  updatedAt,
});

export class AffectService {
  public constructor(private readonly deps: AffectDeps) {}

  /** The configured user's Affect with mood decayed to now; null when june has none yet. */
  public async viewAffect(): Promise<AffectView | null> {
    const current = await this.deps.affect.current(this.deps.userId);
    return current ? toView(current) : null;
  }

  /** Drops the configured user's Affect, so tone starts neutral again. */
  public resetAffect(): Promise<boolean> {
    return this.deps.affect.reset(this.deps.userId);
  }
}
