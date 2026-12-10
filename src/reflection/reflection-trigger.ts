import { canonicalJson, REFLECTION_JOB, sha256Hex } from "@june/core";
import type {
  IClock,
  IMemoryRepository,
  IMessageLog,
  IReflectionRunRepository,
  JobRecord,
  Message,
  ReflectionPayload,
} from "@june/core";

/** Messages read per Turn of the Window; headroom for replies and Sessions that interleave. */
const MESSAGES_PER_TURN = 4;
/** Attempts for a Reflection job; a busy lock retries with backoff. */
const REFLECTION_MAX_ATTEMPTS = 5;

/** The slice of `JobQueue` the trigger uses. */
export interface ReflectionJobs {
  get(id: string): Promise<JobRecord | null>;
  enqueue(
    kind: string,
    options?: { id?: string; payload?: unknown; maxAttempts?: number },
  ): Promise<unknown>;
}

export interface ReflectionTriggerDeps {
  readonly messages: IMessageLog;
  readonly memory: Pick<IMemoryRepository, "listLive">;
  readonly runs: IReflectionRunRepository;
  readonly jobs: ReflectionJobs;
  readonly config: { readonly windowTurns: number; readonly idleMs: number };
  readonly clock: IClock;
}

/** `enqueued`: a new job. `queued`: that Window already has one. `waiting`: not enough Turns, not idle. */
export type TriggerOutcome = "enqueued" | "queued" | "waiting";

/** A finished Turn: the user message and the assistant reply right after it in the same Session. */
export interface FinishedTurn {
  readonly user: Message;
  readonly reply: Message;
}

/** Pairs each user message with the next message of its Session when that is an assistant reply. */
export function finishedTurns(messages: readonly Message[]): readonly FinishedTurn[] {
  return messages.flatMap((user, i) => {
    if (user.role !== "user") return [];
    const reply = messages.slice(i + 1).find((m) => m.sessionId === user.sessionId);
    return reply?.role === "assistant" ? [{ user, reply }] : [];
  });
}

/** The deterministic id of the Reflection job over one Window. */
export async function reflectionJobId(userId: string, turnIds: readonly string[]): Promise<string> {
  return `${REFLECTION_JOB}:${userId}:${await sha256Hex(canonicalJson(turnIds))}`;
}

/**
 * Decides when a user is due a Reflection: N finished Turns since the last completed Window, or
 * the idle timeout after the last Turn with at least one new one. It fixes the Window (the first N
 * new Turns) and the input Memory ids in the job payload, and the job id derives from user and
 * Window, so checking twice never queues the same Window twice.
 */
export class ReflectionTrigger {
  private readonly clock: IClock;

  constructor(private readonly deps: ReflectionTriggerDeps) {
    this.clock = deps.clock;
  }

  public async check(userId: string): Promise<TriggerOutcome> {
    const { windowTurns, idleMs } = this.deps.config;
    const since = await this.cursor(userId);
    const raw = await this.deps.messages.listChatSince(
      userId,
      since,
      windowTurns * MESSAGES_PER_TURN,
    );
    const turns = finishedTurns(raw);
    const last = turns.at(-1);
    if (!last) return "waiting";
    const idle = this.clock.now().getTime() - Date.parse(last.reply.createdAt) >= idleMs;
    if (turns.length < windowTurns && !idle) return "waiting";

    const window = turns.slice(0, windowTurns);
    const turnIds = window.map((t) => t.user.id);
    const id = await reflectionJobId(userId, turnIds);
    if (await this.deps.jobs.get(id)) return "queued";
    const live = await this.deps.memory.listLive(
      userId,
      this.clock.now().toISOString(),
      "semantic",
    );
    const payload: ReflectionPayload = {
      userId,
      turnIds,
      since,
      windowEnd: window.at(-1)!.user.createdAt,
      inputMemoryIds: live.map((m) => m.id),
    };
    await this.deps.jobs.enqueue(REFLECTION_JOB, {
      id,
      payload,
      maxAttempts: REFLECTION_MAX_ATTEMPTS,
    });
    return "enqueued";
  }

  /** Checks every user with chat history; returns how many Reflections it enqueued. */
  public async sweep(): Promise<number> {
    const users = await this.deps.messages.listUserIds();
    const outcomes = await Promise.all(users.map((userId) => this.check(userId)));
    return outcomes.filter((o) => o === "enqueued").length;
  }

  /** The Window end of the user's newest completed Reflection (its `startedAt`), or null. */
  private async cursor(userId: string): Promise<string | null> {
    const runs = await this.deps.runs.listByUser(userId);
    return runs.find((r) => r.status === "done")?.startedAt ?? null;
  }
}
