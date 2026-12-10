import type {
  Affect,
  AffectFeedbackChange,
  Feedback,
  IAffectRepository,
  IFeedbackRepository,
  IReflectionRunRepository,
  ReflectionDiff,
  ReflectionRun,
  ReflectionRunOutcome,
} from "@june/core";
import { HALF_LIFE_BASE, NEUTRAL_MOOD, NEUTRAL_RAPPORT, NEUTRAL_TRUST } from "@june/core";
import { and, desc, eq, gte, sql } from "drizzle-orm";

import type { JuneDb } from "./june-db.ts";
import { affect, feedback, reflectionRuns } from "./schema.ts";

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));
const clampMood = (value: number): number => Math.min(1, Math.max(-1, value));
const HOURS_PER_DAY = 24;

export class SqliteFeedbackRepository implements IFeedbackRepository {
  constructor(private readonly db: JuneDb) {}

  public async insert(record: Feedback): Promise<void> {
    this.db.orm.insert(feedback).values(record).run();
  }

  public async listByTurn(userId: string, turnId: string): Promise<readonly Feedback[]> {
    return this.db.orm
      .select()
      .from(feedback)
      .where(and(eq(feedback.userId, userId), eq(feedback.turnId, turnId)))
      .orderBy(feedback.createdAt, sql`rowid`)
      .all();
  }

  public async listSince(userId: string, since: string): Promise<readonly Feedback[]> {
    return this.db.orm
      .select()
      .from(feedback)
      .where(and(eq(feedback.userId, userId), gte(feedback.createdAt, since)))
      .orderBy(feedback.createdAt, sql`rowid`)
      .all();
  }

  public async deleteByUser(userId: string): Promise<number> {
    return this.db.orm
      .delete(feedback)
      .where(eq(feedback.userId, userId))
      .returning({ id: feedback.id })
      .all().length;
  }
}

export class SqliteAffectRepository implements IAffectRepository {
  constructor(private readonly db: JuneDb) {}

  public async get(userId: string): Promise<Affect | null> {
    const { rapportCycleKey: _key, ...row } = this.db.orm
      .select()
      .from(affect)
      .where(eq(affect.userId, userId))
      .get() ?? { rapportCycleKey: null };
    return "userId" in row ? row : null;
  }

  public async save(record: Affect): Promise<void> {
    const row = { ...record, causeTurnIds: [...record.causeTurnIds] };
    this.db.orm
      .insert(affect)
      .values(row)
      .onConflictDoUpdate({ target: affect.userId, set: row })
      .run();
  }

  public async applyFeedback(userId: string, change: AffectFeedbackChange): Promise<Affect> {
    const { trustDelta, moodDelta, moodHalfLifeHours, turnId, at } = change;
    const halfLivesElapsed = sql`((julianday(${at}) - julianday(${affect.moodAt})) * ${HOURS_PER_DAY} / ${moodHalfLifeHours})`;
    const decayedMood = sql`(${affect.mood} * pow(${HALF_LIFE_BASE}, max(0, ${halfLivesElapsed})))`;
    const { rapportCycleKey: _key, ...row } = this.db.orm
      .insert(affect)
      .values({
        userId,
        rapport: NEUTRAL_RAPPORT,
        trust: clamp01(NEUTRAL_TRUST + trustDelta),
        mood: clampMood(NEUTRAL_MOOD + moodDelta),
        moodAt: at,
        causeTurnIds: [turnId],
        updatedAt: at,
      })
      .onConflictDoUpdate({
        target: affect.userId,
        set: {
          trust: sql`min(1, max(0, ${affect.trust} + ${trustDelta}))`,
          mood: sql`min(1, max(-1, ${decayedMood} + ${moodDelta}))`,
          moodAt: at,
          causeTurnIds: [turnId],
          updatedAt: at,
        },
      })
      .returning()
      .get();
    return row;
  }

  public async moveRapport(
    userId: string,
    step: number,
    cycleKey: string,
    at: string,
  ): Promise<boolean> {
    const moved = this.db.orm
      .insert(affect)
      .values({
        userId,
        rapport: clamp01(NEUTRAL_RAPPORT + step),
        trust: NEUTRAL_TRUST,
        mood: NEUTRAL_MOOD,
        moodAt: at,
        causeTurnIds: [],
        updatedAt: at,
        rapportCycleKey: cycleKey,
      })
      .onConflictDoUpdate({
        target: affect.userId,
        set: {
          rapport: sql`min(1, max(0, ${affect.rapport} + ${step}))`,
          updatedAt: at,
          rapportCycleKey: cycleKey,
        },
        setWhere: sql`${affect.rapportCycleKey} is not ${cycleKey}`,
      })
      .returning({ userId: affect.userId })
      .all();
    return moved.length > 0;
  }

  public async delete(userId: string): Promise<boolean> {
    return (
      this.db.orm
        .delete(affect)
        .where(eq(affect.userId, userId))
        .returning({ userId: affect.userId })
        .all().length > 0
    );
  }
}

const toDiff = (diff: ReflectionDiff | null) =>
  diff
    ? { added: [...diff.added], superseded: [...diff.superseded], forgotten: [...diff.forgotten] }
    : null;

export class SqliteReflectionRunRepository implements IReflectionRunRepository {
  constructor(private readonly db: JuneDb) {}

  public async start(run: ReflectionRun): Promise<boolean> {
    const inserted = this.db.orm
      .insert(reflectionRuns)
      .values({ ...run, diff: toDiff(run.diff) })
      .onConflictDoNothing({ target: [reflectionRuns.userId, reflectionRuns.key] })
      .returning({ id: reflectionRuns.id })
      .all();
    return inserted.length > 0;
  }

  public async findByKey(userId: string, key: string): Promise<ReflectionRun | null> {
    return (
      this.db.orm
        .select()
        .from(reflectionRuns)
        .where(and(eq(reflectionRuns.userId, userId), eq(reflectionRuns.key, key)))
        .get() ?? null
    );
  }

  public async findById(userId: string, id: string): Promise<ReflectionRun | null> {
    return (
      this.db.orm
        .select()
        .from(reflectionRuns)
        .where(and(eq(reflectionRuns.userId, userId), eq(reflectionRuns.id, id)))
        .get() ?? null
    );
  }

  public async listByUser(userId: string): Promise<readonly ReflectionRun[]> {
    return this.db.orm
      .select()
      .from(reflectionRuns)
      .where(eq(reflectionRuns.userId, userId))
      .orderBy(desc(reflectionRuns.startedAt), sql`rowid desc`)
      .all();
  }

  public async finish(userId: string, id: string, outcome: ReflectionRunOutcome): Promise<boolean> {
    const updated = this.db.orm
      .update(reflectionRuns)
      .set({ ...outcome, diff: toDiff(outcome.diff) })
      .where(
        and(
          eq(reflectionRuns.id, id),
          eq(reflectionRuns.userId, userId),
          eq(reflectionRuns.status, "running"),
        ),
      )
      .returning({ id: reflectionRuns.id })
      .all();
    return updated.length > 0;
  }
}
