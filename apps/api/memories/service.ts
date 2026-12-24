import { type ForgetLearningDeps, forgetLearningState } from "@june/affect";
import type { MemoryId } from "@june/contracts/ids";
import type {
  forgetAllResponseSchema,
  MemoryCreateRequest,
  memorySchema,
  MemorySupersedeRequest,
} from "@june/contracts/memory";
import { SKILL_FORGET_JOB, skillForgetJobId } from "@june/core";
import type {
  Envelope,
  GuardVerdict,
  IClock,
  IGuard,
  IIdGenerator,
  IJobStore,
  IMemoryAdmin,
  IMemoryWriter,
  Memory,
  MemoryKind,
  MemoryOp,
  SkillForgetPayload,
} from "@june/core";
import { MEMORY_NOT_FOUND, MemoryNotFound } from "@june/memory";
import type { z } from "zod";

export interface MemoriesDeps {
  readonly admin: IMemoryAdmin;
  /** Creates and supersedes, through the same write path as Extraction. */
  readonly writer: IMemoryWriter;
  /** The writer's Gate 3: asked first, since a user's write is refused where the writer would redact. */
  readonly gate3: IGuard;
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
export type MemoryView = Readonly<z.input<typeof memorySchema>>;

export type WriteOutcome =
  | { readonly status: "written"; readonly memory: MemoryView }
  | { readonly status: "rejected"; readonly reason: string };

const VIEWER_SESSION = "memories";

/** What the user states outright; the viewer has no control for either. */
const USER_IMPORTANCE = 0.6;
const USER_CONFIDENCE = 1;

/**
 * What a full forget removed, and what it queued for the worker. The Skills (rows and directory) go
 * through the worker, the only writer of the skills repo.
 */
export type ForgetAllResult = Readonly<z.input<typeof forgetAllResponseSchema>>;

const SKILL_FORGET_MAX_ATTEMPTS = 5;

/** The Memories viewer's use cases over the configured user's Memories. */
export class MemoriesService {
  constructor(private readonly deps: MemoriesDeps) {}

  /** Live Memories of the configured user, optionally of one kind. */
  public async list(kind?: MemoryKind): Promise<readonly MemoryView[]> {
    const memories = await this.deps.admin.list(this.viewerEnvelope(), kind);
    return memories.map(toView);
  }

  /** Teaches June a Memory in the user's own words. */
  public async create(input: MemoryCreateRequest): Promise<WriteOutcome> {
    const envelope = this.viewerEnvelope();
    const importance = input.importance ?? USER_IMPORTANCE;
    const memory = newUserMemory({ ...input, importance }, envelope);
    const outcome = await this.write({ op: "add", memory }, envelope);
    if (outcome.status === "not_found") throw new Error("an add has no target to miss");
    return outcome;
  }

  /** Supersedes a live Memory with the user's correction: a Memory never changes. */
  public async supersede(
    memoryId: MemoryId,
    input: MemorySupersedeRequest,
  ): Promise<WriteOutcome | { readonly status: "not_found" }> {
    const envelope = this.viewerEnvelope();
    const live = await this.deps.admin.list(envelope);
    const target = live.find((m) => m.id === memoryId);
    if (!target) return { status: "not_found" };
    const importance = input.importance ?? target.importance;
    const memory = newUserMemory({ ...input, importance }, envelope);
    return this.write({ op: "supersede", targetId: memoryId, memory }, envelope);
  }

  /** Forgets one Memory; an unknown id and another user's id are the same domain result. */
  public async forget(memoryId: MemoryId): Promise<"forgotten" | "not_found"> {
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

  /** Refuses on any Gate 3 verdict but `allow`, before the writer can store a redacted form. */
  private async write(
    op: Extract<MemoryOp, { op: "add" | "supersede" }>,
    envelope: Envelope,
  ): Promise<WriteOutcome | { readonly status: "not_found" }> {
    const { gate3, writer } = this.deps;
    const { content } = op.memory;
    const verdict = await gate3.check({ gate: 3, envelope, content, memoryOp: op });
    if (verdict.action !== "allow") return { status: "rejected", reason: refusal(verdict) };
    const [result] = await writer.apply([op], envelope);
    if (result?.status === "written") {
      return { status: "written", memory: toView(result.memory) };
    }
    if (result?.status === "denied" && result.reason === MEMORY_NOT_FOUND) {
      return { status: "not_found" };
    }
    throw new Error("the Memory writer did not write an allowed op");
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

function toView({ id, kind, content, importance, createdAt, expiresAt }: Memory): MemoryView {
  return { id, kind, content, importance, createdAt, expiresAt };
}

function newUserMemory(
  { kind, content, importance }: Required<MemoryCreateRequest>,
  { traceId }: Envelope,
) {
  const provenance = { source: "user", turnId: null, traceId } as const;
  return { kind, content, importance, confidence: USER_CONFIDENCE, provenance };
}

/** What each kind of redaction is called to the user. */
const REFUSED_KINDS: Readonly<Record<string, string>> = {
  email: "an email address",
  phone: "a phone number",
  card: "a card number",
};

function refusal(verdict: Exclude<GuardVerdict, { action: "allow" }>): string {
  if (verdict.action !== "redact") return verdict.reason;
  const found = new Set(verdict.redactions.map((r) => REFUSED_KINDS[r.kind] ?? "a key or token"));
  return `June doesn't keep secrets or personal details, and this holds ${[...found].join(" and ")}. Nothing was saved.`;
}
