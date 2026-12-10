import {
  type ForgetLearningDeps,
  type ForgetLearningResult,
  forgetLearningState,
} from "@june/affect";
import { SKILL_FORGET_JOB, skillForgetJobId } from "@june/core";
import type {
  Envelope,
  IClock,
  IIdGenerator,
  IJobStore,
  IMemoryAdmin,
  MemoryKind,
  SkillForgetPayload,
} from "@june/core";
import { MemoryNotFound } from "@june/memory";

export interface MemoriesDeps {
  readonly admin: IMemoryAdmin;
  /** The job queue's store: a full forget queues the worker's Skill forget. */
  readonly jobs: IJobStore;
  /** Feedback and Affect go with the Memories in a full forget. */
  readonly learning: ForgetLearningDeps;
  /** The single configured user (`JUNE_USER_ID`). */
  readonly userId: string;
  readonly clock: IClock;
  readonly ids: IIdGenerator;
}

/** What the viewer shows for one Memory. */
export interface MemoryView {
  readonly id: string;
  readonly kind: MemoryKind;
  readonly content: string;
  readonly importance: number;
  readonly createdAt: string;
  readonly expiresAt: string | null;
}

const VIEWER_SESSION = "memories";

/** What a full forget removed, and what it queued for the worker. */
export interface ForgetAllResult extends ForgetLearningResult {
  readonly memoriesRemoved: number;
  /** The Skills (rows and directory) go through the worker, the only writer of the skills repo. */
  readonly skillsForgetQueued: true;
}

const SKILL_FORGET_MAX_ATTEMPTS = 5;

/** The Memories viewer's use cases over the configured user's Memories. */
export class MemoriesService {
  public constructor(private readonly deps: MemoriesDeps) {}

  /** Live Memories of the configured user, optionally of one kind. */
  public async list(kind?: MemoryKind): Promise<readonly MemoryView[]> {
    const memories = await this.deps.admin.list(this.viewerEnvelope(), kind);
    return memories.map(({ id, kind, content, importance, createdAt, expiresAt }) => ({
      id,
      kind,
      content,
      importance,
      createdAt,
      expiresAt,
    }));
  }

  /** Forgets one Memory; an unknown id and another user's id are the same domain result. */
  public async forget(memoryId: string): Promise<"forgotten" | "not_found"> {
    try {
      await this.deps.admin.forget(memoryId, this.viewerEnvelope());
      return "forgotten";
    } catch (error) {
      if (error instanceof MemoryNotFound) return "not_found";
      throw error;
    }
  }

  /** Full forget (design decision 12): every Memory, and the Feedback, Affect and Skills, of the configured user only. */
  public async forgetAll(): Promise<ForgetAllResult> {
    const { admin, learning, userId, jobs, clock, ids } = this.deps;
    const memoriesRemoved = await admin.forgetAll(this.viewerEnvelope());
    const learned = await forgetLearningState(learning, userId);
    const payload: SkillForgetPayload = { userId };
    const now = clock.now().getTime();
    await jobs.insert({
      id: skillForgetJobId(userId, ids.next()),
      kind: SKILL_FORGET_JOB,
      payload: JSON.stringify(payload),
      maxAttempts: SKILL_FORGET_MAX_ATTEMPTS,
      runAt: now,
      now,
    });
    return { memoriesRemoved, ...learned, skillsForgetQueued: true };
  }

  /** The viewer is not part of a Session, so each request gets its own trace id. */
  private viewerEnvelope(): Envelope {
    return {
      userId: this.deps.userId,
      sessionId: VIEWER_SESSION,
      traceId: this.deps.ids.nextTraceId(),
      principal: "user",
    };
  }
}
