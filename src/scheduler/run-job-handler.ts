import { safeErrorText, sha256Hex } from "@june/core";
import type {
  Channel,
  Envelope,
  IAlerter,
  IAuditLog,
  ILoopRunner,
  IRunRepository,
  IScheduleRepository,
  IToolCallRepository,
  ITraceSpan,
  ITracer,
  JobRecord,
  LoopEvent,
  Message,
  MessageKind,
  ModelMessage,
  Policy,
  Redaction,
  Run,
  RunPayload,
  Schedule,
  Session,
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
}

/** Builds the model context, with Recall. `ContextBuilder` satisfies it. */
export interface RunContext {
  build(
    history: readonly Message[],
    userMessage: string,
    turn: { readonly envelope: Envelope; readonly parent: ITraceSpan },
  ): Promise<readonly ModelMessage[]>;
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
  readonly gates: RunGates;
  readonly clock?: () => number;
  /** Aborts an in-flight Run when the worker stops. */
  readonly signal?: AbortSignal;
}

const RUN_CHANNEL: Channel = "scheduler";

/** One Run per Schedule fire time, so a retried Job finds the Run its earlier attempt started. */
const runIdFor = (payload: RunPayload): string => `run:${payload.scheduleId}:${payload.fireTime}`;

function parsePayload(text: string): RunPayload {
  const value: unknown = JSON.parse(text);
  const record = typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
  const { userId, scheduleId, fireTime } = record;
  if (typeof userId !== "string" || typeof scheduleId !== "string" || typeof fireTime !== "string") {
    throw new Error("invalid run payload");
  }
  return { userId, scheduleId, fireTime };
}

interface Outcome {
  readonly content: string;
  readonly redactions: readonly Redaction[];
  readonly stopReason: StopReason | "no_result";
  /** Gate 2 denials in the Loop, by Tool name. Names and counts only. */
  readonly denied: ReadonlyMap<string, number>;
}

const describeDenied = (denied: ReadonlyMap<string, number>): string =>
  [...denied].map(([tool, count]) => `${tool} x${count}`).join(", ");

/** One sentence for the user: what failed and which Tool calls were denied. Never args or output. */
function alertSummary(failure: string | null, denied: ReadonlyMap<string, number>): string {
  const parts = [failure ? `Scheduled run failed: ${failure}.` : "Scheduled run finished, but some tool calls were denied."];
  if (denied.size > 0) parts.push(`Denied tool calls: ${describeDenied(denied)}.`);
  return parts.join(" ");
}

/**
 * Runs one firing of a Schedule: a fresh Session on the `scheduler` channel, the Loop under the
 * scheduler Policy, and the result appended to the Schedule's origin Session as a scheduled result.
 */
export class RunJobHandler {
  private readonly clock: () => number;

  constructor(private readonly deps: RunJobHandlerDeps) {
    this.clock = deps.clock ?? Date.now;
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
    let summary: string | null;
    try {
      const outcome = await this.execute(schedule, runEnvelope, span);
      summary = await this.settle(schedule, run, runEnvelope, outcome);
    } catch (error) {
      // A retry reuses this Run; only the last attempt marks it failed and alerts.
      if (job.attempts >= job.maxAttempts) {
        await this.finish(run, "failed", safeErrorText(error));
        // Error class name only: the message may hold args or output.
        await this.alert(schedule, run, runEnvelope, alertSummary(`${errorName(error)} after ${job.attempts} attempts`, new Map()));
      }
      throw error;
    }
    // Once the Run is finished a retry returns early, so this is the only alert of the Run.
    if (summary) await this.alert(schedule, run, runEnvelope, summary);
  }

  private async alert(schedule: Schedule, run: Run, envelope: Envelope, summary: string): Promise<void> {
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
      startedAt: new Date(this.clock()).toISOString(),
      finishedAt: null,
    };
    await this.deps.runs.insert(run);
    return run;
  }

  private async execute(schedule: Schedule, envelope: Envelope, parent: ITraceSpan): Promise<Outcome> {
    const verdict = await this.deps.gates.input(schedule.prompt, envelope);
    if (verdict.action === "deny") return { content: "", redactions: [], stopReason: "no_result", denied: new Map() };
    const messages = await this.deps.context.build([], verdict.text, { envelope, parent });
    const turn = await this.deps.sessions.appendUser(envelope.userId, envelope.sessionId, {
      content: verdict.text,
      redactions: verdict.redactions,
      traceId: envelope.traceId,
    });
    const batches: (readonly Redaction[])[] = [];
    const events = this.deps.gates.reply(
      this.deps.loop.run(envelope, messages, this.deps.policy, this.deps.signal ?? new AbortController().signal, parent),
      envelope,
      { parent, onRedactions: (redactions) => batches.push(redactions) },
    );
    let content = "";
    let stopReason: StopReason = "end";
    const rowIds = new Map<string, string>();
    const denied = new Map<string, number>();
    for await (const event of events) {
      if (event.type === "delta") content += event.text;
      else if (event.type === "done") stopReason = event.stopReason;
      else {
        if (event.type === "tool_call" && event.verdict === "deny") denied.set(event.call.toolName, (denied.get(event.call.toolName) ?? 0) + 1);
        await this.recordToolEvent(envelope, turn.id, rowIds, event);
      }
    }
    return { content, redactions: mergeRedactions(batches), stopReason, denied };
  }

  private async recordToolEvent(
    envelope: Envelope,
    turnId: string,
    rowIds: Map<string, string>,
    event: LoopEvent,
  ): Promise<void> {
    if (event.type === "tool_call") {
      rowIds.set(event.call.callId, event.recordId);
      await this.deps.toolCalls.insert({
        id: event.recordId,
        userId: envelope.userId,
        sessionId: envelope.sessionId,
        messageId: turnId,
        parentToolCallId: null,
        callId: event.call.callId,
        tool: event.call.toolName,
        args: event.call.args,
        verdict: event.verdict,
        ok: null,
        output: null,
        costUsd: 0,
        traceId: envelope.traceId,
        createdAt: new Date(this.clock()).toISOString(),
      });
    } else if (event.type === "tool_result" && event.ran) {
      const rowId = rowIds.get(event.callId);
      if (rowId) await this.deps.toolCalls.recordOutcome(envelope.userId, rowId, { ...event.result, costUsd: event.costUsd ?? 0 });
    }
  }

  /**
   * A Loop that stopped on a budget, or produced nothing, fails the Run without a retry. Returns the
   * alert to raise, or null when the Run succeeded without a Gate 2 denial.
   */
  private async settle(schedule: Schedule, run: Run, envelope: Envelope, outcome: Outcome): Promise<string | null> {
    if (outcome.stopReason !== "end") {
      await this.finish(run, "failed", `run stopped: ${outcome.stopReason}`);
      return alertSummary(`stopped on ${outcome.stopReason}`, outcome.denied);
    }
    if (outcome.content.trim() === "") {
      await this.finish(run, "failed", "run produced no result");
      return alertSummary("no result", outcome.denied);
    }
    const reply = { content: outcome.content, redactions: outcome.redactions, traceId: envelope.traceId };
    // No Extraction Job rides on these messages: a Run's Turn is never learned from.
    await this.deps.sessions.appendAssistant(envelope.userId, envelope.sessionId, reply);
    await this.deps.sessions.appendAssistant(schedule.userId, schedule.originSessionId, {
      ...reply,
      kind: "scheduled_result",
    });
    await this.finish(run, "succeeded", null);
    return outcome.denied.size > 0 ? alertSummary(null, outcome.denied) : null;
  }

  private async finish(run: Run, status: "succeeded" | "failed", error: string | null): Promise<void> {
    await this.deps.runs.finish(run.userId, run.id, { status, error, finishedAt: new Date(this.clock()).toISOString() });
  }

  private async auditSkipped(payload: RunPayload, envelope: Envelope, reason: "deleted" | "paused"): Promise<void> {
    await this.deps.audit.append({
      envelope: { ...envelope, userId: payload.userId },
      action: "run.skipped",
      payloadHash: await sha256Hex(JSON.stringify({ ...payload, reason })),
      occurredAt: new Date(this.clock()).toISOString(),
    });
  }
}

const errorName = (error: unknown): string => (error instanceof Error ? error.name : "UnknownError");

/** Sums redaction counts per kind across batches. */
function mergeRedactions(batches: readonly (readonly Redaction[])[]): readonly Redaction[] {
  const counts = new Map<string, number>();
  for (const { kind, count } of batches.flat()) counts.set(kind, (counts.get(kind) ?? 0) + count);
  return [...counts].map(([kind, count]) => ({ kind, count }));
}
