import { canonicalJson, safeErrorText, sha256Hex, SPAN_NAME, withSpan } from "@june/core";
import type {
  Envelope,
  IClock,
  IIdGenerator,
  ITraceSpan,
  JobRecord,
  ReflectionDiff,
  ReflectionPayload,
  ReflectionRun,
} from "@june/core";

import { createReflectorParts } from "./factory.ts";
import type { ReflectorParts } from "./factory.ts";
import type { ReflectorDeps } from "./types.ts";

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

  constructor(
    private readonly deps: ReflectorDeps,
    private readonly parts: ReflectorParts = createReflectorParts(deps),
  ) {
    this.clock = deps.clock;
    this.ids = deps.ids;
  }

  /** The diff of the run that did the work: this one, or the earlier `done` run of the same Window. */
  public async handle(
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
        SPAN_NAME.reflectionRun,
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
    const { inputs, proposer, writer } = this.parts;
    const window = await inputs.gather(payload);
    const output = await proposer.propose(window, envelope, span);
    const ops = await proposer.plan(output, {
      key,
      runId,
      turnIds: window.turns.map((t) => t.user.id),
      userModel: window.userModel,
      memories: window.memories,
      hasCorrection: window.feedback.some((f) => f.kind === "correction"),
    });
    const diff = await writer.write(ops, userId, key, envelope);
    await writer.moveRapport(userId, key, window.feedback);
    return diff;
  }

  private now(): string {
    return this.clock.now().toISOString();
  }
}

const EMPTY_DIFF: ReflectionDiff = { added: [], superseded: [], forgotten: [] };
const storedDiff = (run: ReflectionRun): ReflectionDiff => run.diff ?? EMPTY_DIFF;
