import { canonicalJson, safeErrorText, sha256Hex, withSpan } from "@june/core";
import type {
  Envelope,
  Feedback,
  IAffectRepository,
  IClock,
  IFeedbackRepository,
  IIdGenerator,
  ILeaseLock,
  IMemoryRepository,
  IMemoryWriter,
  IMessageLog,
  IReflectionRunRepository,
  ITracer,
  ITraceSpan,
  JobRecord,
  Memory,
  MemoryOp,
  MemoryOpResult,
  NewMemory,
  Provenance,
  ReflectionDiff,
  ReflectionPayload,
  ReflectionRun,
  ReflectionTag,
} from "@june/core";

import { turnRef } from "./reflection-agent.ts";
import type { ReflectionAgent } from "./reflection-agent.ts";
import type { ReflectionOutput, ReflectionProposal } from "./reflection-output.ts";
import { finishedTurns } from "./reflection-trigger.ts";
import type { FinishedTurn } from "./reflection-trigger.ts";

/** The per-user lock name; one Reflection at a time per user. */
export const reflectionLockName = (userId: string): string => `reflection:${userId}`;

/** The Envelope session id of one Reflection run. */
export const reflectionSessionId = (runId: string): string => `reflection:${runId}`;

/** Another Reflection of the same user holds the lock; the job retries with backoff. */
export class ReflectionBusy extends Error {
  constructor() {
    super("another Reflection holds this user's lock");
    this.name = "ReflectionBusy";
  }
}

export interface ReflectorDeps {
  /** Reads a Window and proposes the changes (its gateway's `small` Tier). */
  readonly agent: Pick<ReflectionAgent, "reflect">;
  readonly messages: IMessageLog;
  readonly feedback: Pick<IFeedbackRepository, "listSince">;
  /** `listOpsByTrace` is the retry idempotency: an op whose key already has a row was applied. */
  readonly memory: Pick<IMemoryRepository, "findById" | "listOpsByTrace">;
  /** Every write passes Gate 3 there. */
  readonly writer: IMemoryWriter;
  readonly runs: IReflectionRunRepository;
  readonly lock: ILeaseLock;
  readonly tracer: ITracer;
  /** Moves rapport once per cycle. Without it Reflection leaves Affect alone. */
  readonly rapport?: RapportDeps;
  readonly clock: IClock;
  readonly ids: IIdGenerator;
}

export interface RapportDeps {
  /** One atomic write per cycle: mood decays on read, so Reflection must not rewrite the row. */
  readonly affect: Pick<IAffectRepository, "moveRapport">;
  /** How far one cycle moves rapport (0..1). */
  readonly delta: number;
}

const NEGATIVE_KINDS: ReadonlySet<Feedback["kind"]> = new Set([
  "thumbs_down",
  "correction",
  "re_ask",
  "abandon",
]);

/** What `keyedOps` needs to turn a Reflection output into ops. */
interface OpContext {
  readonly key: string;
  readonly runId: string;
  readonly turnIds: readonly string[];
  readonly userModel: Memory | null;
  /** The Memories shown to the model as `m1`, `m2`, ... */
  readonly memories: readonly Memory[];
  readonly hasCorrection: boolean;
}

type KeyedOp = MemoryOp & { readonly key: string };

const MESSAGES_PER_TURN = 4;
const EPOCH = "1970-01-01T00:00:00.000Z";

/**
 * Handles a `reflection.run` job (D5). Under a per-user lock it derives the idempotency key (a hash
 * of the user, the Window and the input Memory ids), returns at once when a run with that key is
 * `done` (giving back its stored diff), and otherwise has the `ReflectionAgent` read the Window and writes facts, Lessons and the
 * user model through the writer (Gate 3, source `reflection`). The run row holds Memory ids only.
 * A failed attempt leaves a `failed` row and throws; the retry runs under `<key>#<attempt>`.
 */
export class Reflector {
  private readonly clock: IClock;
  private readonly ids: IIdGenerator;

  constructor(private readonly deps: ReflectorDeps) {
    this.clock = deps.clock;
    this.ids = deps.ids;
  }

  /** The diff of the run that did the work: this one, or the earlier `done` run of the same Window. */
  async handle(
    job: JobRecord,
    jobEnvelope: Envelope,
    parent?: ITraceSpan,
  ): Promise<ReflectionDiff> {
    const payload = JSON.parse(job.payload) as ReflectionPayload;
    const { userId } = payload;
    const key = await sha256Hex(
      canonicalJson({ userId, turnIds: payload.turnIds, inputMemoryIds: payload.inputMemoryIds }),
    );
    const alreadyDone = await this.findDone(userId, key);
    if (alreadyDone) return storedDiff(alreadyDone);

    const lockName = reflectionLockName(userId);
    if (!(await this.deps.lock.tryAcquire(lockName))) throw new ReflectionBusy();
    try {
      const doneMeanwhile = await this.findDone(userId, key);
      if (doneMeanwhile) return storedDiff(doneMeanwhile);
      return await this.run(payload, key, job.attempts, jobEnvelope, parent);
    } finally {
      await this.deps.lock.release(lockName);
    }
  }

  private async findDone(userId: string, key: string): Promise<ReflectionRun | undefined> {
    const runs = await this.deps.runs.listByUser(userId);
    return runs.find((r) => r.status === "done" && (r.key === key || r.key.startsWith(`${key}#`)));
  }

  private async run(
    payload: ReflectionPayload,
    key: string,
    attempt: number,
    jobEnvelope: Envelope,
    parent?: ITraceSpan,
  ): Promise<ReflectionDiff> {
    const { userId } = payload;
    const run = await this.startRun(payload, key, attempt);
    const envelope: Envelope = { ...jobEnvelope, userId, sessionId: reflectionSessionId(run.id) };
    try {
      const diff = await withSpan(
        this.deps.tracer,
        "reflection.run",
        { traceId: envelope.traceId, ...(parent ? { parent } : {}) },
        (span) => this.reflect(payload, key, run.id, envelope, span),
      );
      await this.deps.runs.finish(userId, run.id, {
        status: "done",
        diff,
        error: null,
        finishedAt: this.now(),
      });
      return diff;
    } catch (error) {
      await this.deps.runs.finish(userId, run.id, {
        status: "failed",
        diff: null,
        error: safeErrorText(error),
        finishedAt: this.now(),
      });
      throw error;
    }
  }

  /** `startedAt` is the Window's end: it is the cursor the next Window starts after. */
  private async startRun(
    payload: ReflectionPayload,
    key: string,
    attempt: number,
  ): Promise<ReflectionRun> {
    const base: ReflectionRun = {
      id: this.ids.next(),
      userId: payload.userId,
      key,
      status: "running",
      diff: null,
      error: null,
      startedAt: payload.windowEnd,
      finishedAt: null,
    };
    if (await this.deps.runs.start(base)) return base;
    const retry = { ...base, key: `${key}#${attempt}` };
    if (await this.deps.runs.start(retry)) return retry;
    throw new Error("Reflection: this attempt already has a run.");
  }

  private async reflect(
    payload: ReflectionPayload,
    key: string,
    runId: string,
    envelope: Envelope,
    span: ITraceSpan,
  ): Promise<ReflectionDiff> {
    const { userId } = payload;
    const turns = await this.loadWindow(payload);
    const feedback = (await this.deps.feedback.listSince(userId, payload.since ?? EPOCH)).filter(
      (f) => payload.turnIds.includes(f.turnId),
    );
    const inputs = await this.loadMemories(userId, payload.inputMemoryIds);
    const userModel = inputs.find((m) => m.provenance.reflectionTag === "user_model") ?? null;
    const memories = inputs.filter((m) => m !== userModel);

    const output = await this.deps.agent.reflect(
      { turns, feedback, memories, userModel },
      envelope,
      span,
    );
    const turnIds = turns.map((t) => t.user.id);
    const hasCorrection = feedback.some((f) => f.kind === "correction");
    const ops = await this.keyedOps(output, {
      key,
      runId,
      turnIds,
      userModel,
      memories,
      hasCorrection,
    });
    const todo = await this.unapplied(ops, userId, key);
    const diff: ReflectionDiff =
      todo.length === 0
        ? { added: [], superseded: [], forgotten: [] }
        : diffOf(todo, await this.deps.writer.apply(todo, envelope));
    await this.moveRapport(userId, key, feedback);
    return diff;
  }

  /**
   * Once per cycle: up by one step when the Window held Feedback and no more of it was negative than
   * positive, down when it went badly, and not at all when there was none. The write is atomic and
   * keyed by the cycle, so a retry after a partial failure skips it.
   */
  private async moveRapport(
    userId: string,
    cycleKey: string,
    feedback: readonly Feedback[],
  ): Promise<void> {
    const { rapport } = this.deps;
    if (!rapport || feedback.length === 0) return;
    const negative = feedback.filter((f) => NEGATIVE_KINDS.has(f.kind)).length;
    const positive = feedback.length - negative;
    const step = negative > positive ? -rapport.delta : rapport.delta;
    await rapport.affect.moveRapport(userId, step, cycleKey, this.now());
  }

  private async loadWindow(payload: ReflectionPayload): Promise<readonly FinishedTurn[]> {
    const raw = await this.deps.messages.listChatSince(
      payload.userId,
      payload.since,
      payload.turnIds.length * MESSAGES_PER_TURN,
    );
    const byId = new Map(finishedTurns(raw).map((t) => [t.user.id, t] as const));
    return payload.turnIds.flatMap((id) => byId.get(id) ?? []);
  }

  private async loadMemories(userId: string, ids: readonly string[]): Promise<readonly Memory[]> {
    const found = await Promise.all(ids.map((id) => this.deps.memory.findById(userId, id)));
    return found.filter((m): m is Memory => m !== null && m.supersededBy === null);
  }

  private async keyedOps(output: ReflectionOutput, ctx: OpContext): Promise<readonly KeyedOp[]> {
    const memory = (p: ReflectionProposal, tag: ReflectionTag): NewMemory => ({
      kind: "semantic",
      content: p.content,
      importance: p.importance,
      confidence: p.confidence,
      provenance: this.provenance(p, tag, ctx),
    });
    const ops: MemoryOp[] = [
      ...output.facts.map((p): MemoryOp => ({ op: "add", memory: memory(p, "fact") })),
      ...output.lessons.map((p): MemoryOp => ({ op: "add", memory: memory(p, "lesson") })),
      ...(output.userModel
        ? [
            ctx.userModel
              ? ({
                  op: "supersede",
                  targetId: ctx.userModel.id,
                  memory: memory(output.userModel, "user_model"),
                } as const)
              : ({ op: "add", memory: memory(output.userModel, "user_model") } as const),
          ]
        : []),
      ...this.supersedes(output, ctx, memory),
    ];
    return Promise.all(ops.map(async (op) => ({ ...op, key: await opKey(ctx.key, op) })));
  }

  /**
   * A Correction proposal supersedes the Memory it names. It needs a Correction in the Window and a
   * target the model was shown; otherwise it is dropped and nothing is written.
   */
  private supersedes(
    output: ReflectionOutput,
    ctx: { memories: readonly Memory[]; hasCorrection: boolean },
    memory: (p: ReflectionProposal, tag: ReflectionTag) => NewMemory,
  ): readonly MemoryOp[] {
    if (!ctx.hasCorrection) return [];
    return output.corrections.flatMap((c): MemoryOp[] => {
      const target = ctx.memories.find((_, i) => `m${i + 1}` === c.target);
      return target ? [{ op: "supersede", targetId: target.id, memory: memory(c, "fact") }] : [];
    });
  }

  /** Supporting refs `t1`... map to Turn ids; one the model was not shown is dropped, and none left is rejected by Gate 3. */
  private provenance(
    proposal: ReflectionProposal,
    tag: ReflectionTag,
    ctx: { key: string; runId: string; turnIds: readonly string[] },
  ): Provenance {
    const supportingTurnIds = proposal.supportingTurns.flatMap((ref) => {
      const index = ctx.turnIds.findIndex((_, i) => turnRef(i) === ref);
      return index < 0 ? [] : [ctx.turnIds[index]!];
    });
    return {
      source: "reflection",
      turnId: null,
      traceId: ctx.key,
      reflectionRunId: ctx.runId,
      supportingTurnIds: [...new Set(supportingTurnIds)],
      reflectionTag: tag,
    };
  }

  private async unapplied(
    ops: readonly KeyedOp[],
    userId: string,
    key: string,
  ): Promise<readonly MemoryOp[]> {
    const done = new Set(
      (await this.deps.memory.listOpsByTrace(userId, key)).map((row) => row.opKey),
    );
    return ops.filter((op) => !done.has(op.key));
  }

  private now(): string {
    return this.clock.now().toISOString();
  }
}

async function opKey(key: string, op: MemoryOp): Promise<string> {
  const content = op.op === "forget" ? null : op.memory.content;
  const targetId = op.op === "add" ? null : op.targetId;
  return `${key}:${await sha256Hex(canonicalJson({ op: op.op, targetId, content }))}`;
}

/** Memory ids only: what each written or forgotten op created, replaced or removed. */
function diffOf(ops: readonly MemoryOp[], results: readonly MemoryOpResult[]): ReflectionDiff {
  const added: string[] = [];
  const superseded: string[] = [];
  const forgotten: string[] = [];
  ops.forEach((op, i) => {
    const result = results[i];
    if (result?.status === "written") {
      added.push(result.memory.id);
      if (op.op === "supersede") superseded.push(op.targetId);
    } else if (result?.status === "forgotten") {
      forgotten.push(result.memoryId);
    }
  });
  return { added, superseded, forgotten };
}

const EMPTY_DIFF: ReflectionDiff = { added: [], superseded: [], forgotten: [] };
const storedDiff = (run: ReflectionRun): ReflectionDiff => run.diff ?? EMPTY_DIFF;
