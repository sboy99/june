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

/** The viewer is not part of a Session, so each request gets its own trace id. */
function viewerEnvelope(deps: MemoriesDeps): Envelope {
  return {
    userId: deps.userId,
    sessionId: VIEWER_SESSION,
    traceId: deps.ids.nextTraceId(),
    principal: "user",
  };
}

/** Live Memories of the configured user, optionally of one kind. */
export async function listMemories(
  deps: MemoriesDeps,
  kind?: MemoryKind,
): Promise<readonly MemoryView[]> {
  const memories = await deps.admin.list(viewerEnvelope(deps), kind);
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
export async function forgetMemory(
  deps: MemoriesDeps,
  memoryId: string,
): Promise<"forgotten" | "not_found"> {
  try {
    await deps.admin.forget(memoryId, viewerEnvelope(deps));
    return "forgotten";
  } catch (error) {
    if (error instanceof MemoryNotFound) return "not_found";
    throw error;
  }
}

/** What a full forget removed, and what it queued for the worker. */
export interface ForgetAllResult extends ForgetLearningResult {
  readonly memoriesRemoved: number;
  /** The Skills (rows and directory) go through the worker, the only writer of the skills repo. */
  readonly skillsForgetQueued: true;
}

const SKILL_FORGET_MAX_ATTEMPTS = 5;

/** Full forget (design decision 12): every Memory, and the Feedback, Affect and Skills, of the configured user only. */
export async function forgetAllMemories(deps: MemoriesDeps): Promise<ForgetAllResult> {
  const memoriesRemoved = await deps.admin.forgetAll(viewerEnvelope(deps));
  const learning = await forgetLearningState(deps.learning, deps.userId);
  const payload: SkillForgetPayload = { userId: deps.userId };
  const now = deps.clock.now().getTime();
  await deps.jobs.insert({
    id: skillForgetJobId(deps.userId, deps.ids.next()),
    kind: SKILL_FORGET_JOB,
    payload: JSON.stringify(payload),
    maxAttempts: SKILL_FORGET_MAX_ATTEMPTS,
    runAt: now,
    now,
  });
  return { memoriesRemoved, ...learning, skillsForgetQueued: true };
}
