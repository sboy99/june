import { createToolCallRecorder, isoAt, safeErrorText, sha256Hex, SKILL_TOOLS } from "@june/core";
import type {
  Channel,
  Envelope,
  IAlerter,
  IAuditLog,
  IClock,
  ILoopRunner,
  IRunRepository,
  IScheduleRepository,
  ISkillInjectionRepository,
  IToolCallRepository,
  ITracer,
  ITraceSpan,
  JobRecord,
  LoopEvent,
  Message,
  MessageKind,
  ModelMessage,
  NarrowToCeiling,
  Policy,
  Redaction,
  Run,
  RunPayload,
  Schedule,
  Session,
  SkillMatch,
  StopReason,
} from "@june/core";

/** What the Run handler needs to store a message. `SessionManager` satisfies it. */
export interface RunMessage {
  readonly content: string;
  readonly redactions: readonly Redaction[];
  readonly traceId: string;
  readonly kind?: MessageKind;
}

/** Sessions for Runs and the origin Session. `SessionManager` satisfies it. */
export interface RunSessions {
  create(userId: string, channel: Channel): Promise<Session>;
  appendUser(userId: string, sessionId: string, message: RunMessage): Promise<Message>;
  appendAssistant(userId: string, sessionId: string, message: RunMessage): Promise<Message>;
  /** The conversation oldest first; lets a retried delivery see what an earlier attempt stored. */
  history(userId: string, sessionId: string): Promise<readonly Message[]>;
}

/** Builds the model context, with Recall. `ContextBuilder` satisfies it. */
export interface RunContext {
  build(
    history: readonly Message[],
    userMessage: string,
    turn: { readonly envelope: Envelope; readonly parent: ITraceSpan },
  ): Promise<{ readonly messages: readonly ModelMessage[]; readonly skill?: SkillMatch }>;
}

export type RunInputVerdict =
  | { readonly action: "allow"; readonly text: string; readonly redactions: readonly Redaction[] }
  | { readonly action: "deny"; readonly message: string };

/** Gate 1 on the prompt and Gate 4 on the reply, as for any Turn. */
export interface RunGates {
  input(content: string, envelope: Envelope): Promise<RunInputVerdict>;
  reply(
    stream: AsyncIterable<LoopEvent>,
    envelope: Envelope,
    turn: { readonly parent: ITraceSpan; onRedactions(redactions: readonly Redaction[]): void },
  ): AsyncIterable<LoopEvent>;
}

export interface RunJobHandlerDeps {
  readonly schedules: IScheduleRepository;
  readonly runs: IRunRepository;
  readonly sessions: RunSessions;
  readonly toolCalls: IToolCallRepository;
  readonly audit: IAuditLog;
  /** Tells the user once when a Run fails or a risky Tool call was denied. */
  readonly alerter: IAlerter;
  readonly tracer: ITracer;
  /** The worker's own Loop (ADR-0006): the `scheduler` Policy applies and no Approval is ever opened. */
  readonly loop: ILoopRunner;
  /** The `scheduler` Policy. */
  readonly policy: Policy;
  readonly context: RunContext;
  /** `narrowToCeiling` from `src/guard`; a Run with a matched Skill runs under its Tool ceiling. */
  readonly narrowToCeiling: NarrowToCeiling;
  /** Stores each Skill injection against the Run's Turn. */
  readonly skillInjections: ISkillInjectionRepository;
  readonly gates: RunGates;
  readonly clock: IClock;
  /** Aborts an in-flight Run when the worker stops. */
  readonly signal?: AbortSignal;
}

const RUN_CHANNEL: Channel = "scheduler";

/** One Run per Schedule fire time, so a retried Job finds the Run its earlier attempt started. */
const runIdFor = (payload: RunPayload): string => `run:${payload.scheduleId}:${payload.fireTime}`;

function parsePayload(text: string): RunPayload {
  const value: unknown = JSON.parse(text);
  const record =
    typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
  const { userId, scheduleId, fireTime } = record;
  if (
    typeof userId !== "string" ||
    typeof scheduleId !== "string" ||
    typeof fireTime !== "string"
  ) {
    throw new Error("invalid run payload");
  }
  return { userId, scheduleId, fireTime };
}

interface Outcome {
  readonly content: string;
  readonly redactions: readonly Redaction[];
  readonly stopReason: StopReason | "no_result";
  /** Gate 2 denials in the Loop, by Tool name. Names and counts only. */
  readonly deniedCountsByTool: ReadonlyMap<string, number>;
}

type Reply = Pick<RunMessage, "content" | "redactions" | "traceId">;

/** What to do with a finished Loop: the reply to deliver, the alert to raise, how the Run ends. */
interface Conclusion {
  readonly status: "succeeded" | "failed";
  readonly error: string | null;
  readonly reply: Reply | null;
  readonly alert: string | null;
}

const describeDenied = (denied: ReadonlyMap<string, number>): string =>
  [...denied].map(([tool, count]) => `${tool} x${count}`).join(", ");

/** One sentence for the user: what failed and which Tool calls were denied. Never args or output. */
function alertSummary(failure: string | null, denied: ReadonlyMap<string, number>): string {
  const parts = [
    failure
      ? `Scheduled run failed: ${failure}.`
      : "Scheduled run finished, but some tool calls were denied.",
  ];
  if (denied.size > 0) parts.push(`Denied tool calls: ${describeDenied(denied)}.`);
  return parts.join(" ");
}

/**
 * A Loop that stopped on a budget, or produced nothing, fails the Run without a retry. Otherwise the
 * Run succeeds, with an alert only when a Gate 2 denial happened.
 */
function conclusionOf(outcome: Outcome, traceId: string): Conclusion {
  const denied = outcome.deniedCountsByTool;
  if (outcome.stopReason !== "end") {
    const alert = alertSummary(`stopped on ${outcome.stopReason}`, denied);
    return { status: "failed", error: `run stopped: ${outcome.stopReason}`, reply: null, alert };
  }
  if (outcome.content.trim() === "") {
    return {
      status: "failed",
      error: "run produced no result",
      reply: null,
      alert: alertSummary("no result", denied),
    };
  }
  const reply = { content: outcome.content, redactions: outcome.redactions, traceId };
  return {
    status: "succeeded",
    error: null,
    reply,
    alert: denied.size > 0 ? alertSummary(null, denied) : null,
  };
}

/**
 * Runs one firing of a Schedule: a fresh Session on the `scheduler` channel, the Loop under the
 * scheduler Policy, and the result appended to the Schedule's origin Session as a scheduled result.
 */
export class RunJobHandler {
  private readonly clock: IClock;

  constructor(private readonly deps: RunJobHandlerDeps) {
    this.clock = deps.clock;
  }

  async handle(job: JobRecord, envelope: Envelope, span: ITraceSpan): Promise<void> {
    const payload = parsePayload(job.payload);
    const schedule = await this.deps.schedules.findById(payload.userId, payload.scheduleId);
    if (!schedule || schedule.status !== "active") {
      await this.auditSkipped(payload, envelope, schedule ? "paused" : "deleted");
      return;
    }
    const run = await this.startRun(schedule, payload);
    if (run.status !== "running") return;
    const runEnvelope: Envelope = {
      userId: schedule.userId,
      sessionId: run.sessionId,
      traceId: envelope.traceId,
      principal: "scheduler",
    };
    span.setAttribute("run.id", run.id);
    // Filled as the Loop runs, so a failed attempt still reports what it was denied.
    const denied = new Map<string, number>();
    try {
      const outcome = await this.execute(schedule, runEnvelope, span, denied);
      await this.conclude(schedule, run, runEnvelope, conclusionOf(outcome, runEnvelope.traceId));
    } catch (error) {
      // A retry reuses this Run; only the last attempt marks it failed and alerts.
      if (job.attempts >= job.maxAttempts) {
        await this.finish(run, "failed", safeErrorText(error));
        // Error class name only: the message may hold args or output.
        await this.alert(
          schedule,
          run,
          runEnvelope,
          alertSummary(`${errorName(error)} after ${job.attempts} attempts`, denied),
        );
      }
      throw error;
    }
  }

  private async alert(
    schedule: Schedule,
    run: Run,
    envelope: Envelope,
    summary: string,
  ): Promise<void> {
    await this.deps.alerter.alert({
      userId: schedule.userId,
      scheduleId: schedule.id,
      runId: run.id,
      originSessionId: schedule.originSessionId,
      traceId: envelope.traceId,
      summary,
    });
  }

  /** The Run of this fire time: the earlier attempt's, or a new one in a fresh Session. */
  private async startRun(schedule: Schedule, payload: RunPayload): Promise<Run> {
    const id = runIdFor(payload);
    const existing = await this.deps.runs.findById(schedule.userId, id);
    if (existing) return existing;
    const session = await this.deps.sessions.create(schedule.userId, RUN_CHANNEL);
    const run: Run = {
      id,
      userId: schedule.userId,
      scheduleId: schedule.id,
      sessionId: session.id,
      fireTime: payload.fireTime,
      status: "running",
      error: null,
      startedAt: this.clock.now().toISOString(),
      finishedAt: null,
    };
    await this.deps.runs.insert(run);
    return run;
  }

  private async execute(
    schedule: Schedule,
    envelope: Envelope,
    parent: ITraceSpan,
    denied: Map<string, number>,
  ): Promise<Outcome> {
    const verdict = await this.deps.gates.input(schedule.prompt, envelope);
    if (verdict.action === "deny")
      return { content: "", redactions: [], stopReason: "no_result", deniedCountsByTool: denied };
    const { messages, skill } = await this.deps.context.build([], verdict.text, {
      envelope,
      parent,
    });
    const turn = await this.deps.sessions.appendUser(envelope.userId, envelope.sessionId, {
      content: verdict.text,
      redactions: verdict.redactions,
      traceId: envelope.traceId,
    });
    if (skill) await this.recordInjection(envelope, turn.id, skill);
    // "Skill wins", as in a chat Turn: the Grant narrows to the Skill's Tool ceiling and its ceiling picks the toolsets.
    const policy = skill
      ? {
          ...this.deps.policy,
          grant: this.deps.narrowToCeiling(this.deps.policy.grant, skill.toolCeiling),
        }
      : this.deps.policy;
    const batches: (readonly Redaction[])[] = [];
    const events = this.deps.gates.reply(
      this.deps.loop.run(
        envelope,
        messages,
        policy,
        this.deps.signal ?? new AbortController().signal,
        parent,
        skill ? SKILL_TOOLS : undefined,
      ),
      envelope,
      { parent, onRedactions: (redactions) => batches.push(redactions) },
    );
    let content = "";
    let stopReason: StopReason = "end";
    const recorder = createToolCallRecorder(this.deps.toolCalls, this.deps.clock, {
      envelope,
      messageId: turn.id,
      parentToolCallId: null,
    });
    for await (const event of events) {
      if (event.type === "delta") content += event.text;
      else if (event.type === "done") stopReason = event.stopReason;
      else {
        if (event.type === "tool_call" && event.verdict === "deny")
          denied.set(event.call.toolName, (denied.get(event.call.toolName) ?? 0) + 1);
        await recorder.record(event);
      }
    }
    return {
      content,
      redactions: mergeRedactions(batches),
      stopReason,
      deniedCountsByTool: denied,
    };
  }

  private async recordInjection(
    envelope: Envelope,
    turnId: string,
    skill: SkillMatch,
  ): Promise<void> {
    await this.deps.skillInjections.record({
      userId: envelope.userId,
      turnId,
      traceId: envelope.traceId,
      skillName: skill.name,
      version: skill.version,
      similarity: skill.similarity,
      injectedAt: this.clock.now().toISOString(),
    });
  }

  /**
   * Delivery, then the alert, then finishing the Run, in that order. A failure in any step leaves the
   * Run open so the retry redoes it: delivery skips what is already stored, and an alert is never
   * lost to a finished Run. The one repeat a retry can cause is an alert after a failed finish.
   */
  private async conclude(
    schedule: Schedule,
    run: Run,
    envelope: Envelope,
    conclusion: Conclusion,
  ): Promise<void> {
    if (conclusion.reply) await this.deliver(schedule, run, envelope, conclusion.reply);
    if (conclusion.alert) await this.alert(schedule, run, envelope, conclusion.alert);
    await this.finish(run, conclusion.status, conclusion.error);
  }

  /** Appends the reply to the Run's Session and the origin Session, skipping what an earlier attempt stored. */
  private async deliver(
    schedule: Schedule,
    run: Run,
    envelope: Envelope,
    reply: Reply,
  ): Promise<void> {
    // No Extraction Job rides on these messages: a Run's Turn is never learned from.
    const inRun = await this.deps.sessions.history(envelope.userId, envelope.sessionId);
    if (!inRun.some((m) => m.role === "assistant")) {
      await this.deps.sessions.appendAssistant(envelope.userId, envelope.sessionId, reply);
    }
    const inOrigin = await this.deps.sessions.history(schedule.userId, schedule.originSessionId);
    const delivered = inOrigin.some(
      (m) =>
        m.kind === "scheduled_result" &&
        m.content === reply.content &&
        m.createdAt >= run.startedAt,
    );
    if (!delivered) {
      await this.deps.sessions.appendAssistant(schedule.userId, schedule.originSessionId, {
        ...reply,
        kind: "scheduled_result",
      });
    }
  }

  private async finish(
    run: Run,
    status: "succeeded" | "failed",
    error: string | null,
  ): Promise<void> {
    await this.deps.runs.finish(run.userId, run.id, {
      status,
      error,
      finishedAt: this.clock.now().toISOString(),
    });
  }

  private async auditSkipped(
    payload: RunPayload,
    envelope: Envelope,
    reason: "deleted" | "paused",
  ): Promise<void> {
    await this.deps.audit.append({
      envelope: { ...envelope, userId: payload.userId },
      action: "run.skipped",
      payloadHash: await sha256Hex(JSON.stringify({ ...payload, reason })),
      occurredAt: this.clock.now().toISOString(),
    });
  }
}

const errorName = (error: unknown): string =>
  error instanceof Error ? error.name : "UnknownError";

/** Sums redaction counts per kind across batches. */
function mergeRedactions(batches: readonly (readonly Redaction[])[]): readonly Redaction[] {
  const counts = new Map<string, number>();
  for (const { kind, count } of batches.flat()) counts.set(kind, (counts.get(kind) ?? 0) + count);
  return [...counts].map(([kind, count]) => ({ kind, count }));
}
