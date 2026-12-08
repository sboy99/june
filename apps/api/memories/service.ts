import { forgetLearningState, type ForgetLearningDeps, type ForgetLearningResult } from "@june/affect";
import type { Envelope, IMemoryAdmin, MemoryKind } from "@june/core";
import { MemoryNotFound } from "@june/memory";

export interface MemoriesDeps {
  readonly admin: IMemoryAdmin;
  /** Feedback and Affect go with the Memories in a full forget. */
  readonly learning: ForgetLearningDeps;
  /** The single configured user (`JUNE_USER_ID`). */
  readonly userId: string;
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
function viewerEnvelope(userId: string): Envelope {
  return { userId, sessionId: VIEWER_SESSION, traceId: crypto.randomUUID(), principal: "user" };
}

/** Live Memories of the configured user, optionally of one kind. */
export async function listMemories(deps: MemoriesDeps, kind?: MemoryKind): Promise<readonly MemoryView[]> {
  const memories = await deps.admin.list(viewerEnvelope(deps.userId), kind);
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
export async function forgetMemory(deps: MemoriesDeps, memoryId: string): Promise<"forgotten" | "not_found"> {
  try {
    await deps.admin.forget(memoryId, viewerEnvelope(deps.userId));
    return "forgotten";
  } catch (error) {
    if (error instanceof MemoryNotFound) return "not_found";
    throw error;
  }
}

/** What a full forget removed. */
export interface ForgetAllResult extends ForgetLearningResult {
  readonly memoriesRemoved: number;
}

/** Full forget (design decision 12): every Memory, and the Feedback and Affect, of the configured user only. */
export async function forgetAllMemories(deps: MemoriesDeps): Promise<ForgetAllResult> {
  const memoriesRemoved = await deps.admin.forgetAll(viewerEnvelope(deps.userId));
  const learning = await forgetLearningState(deps.learning, deps.userId);
  return { memoriesRemoved, ...learning };
}
