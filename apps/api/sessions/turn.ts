import type { ContextBuilder, SkillMatch } from "@june/context";
import {
  CONTEXT_COMPONENTS,
  contextBudgetAttributes,
  estimateToolSpecsTokens,
  FEEDBACK_CLASSIFY_JOB,
  feedbackClassifyJobId,
  METRIC,
  safeErrorText,
  sha256Hex,
  SKILL_TOOLS,
  TURN_EXTRACT_JOB,
  TURN_JOB_MAX_ATTEMPTS,
  turnExtractJobId,
  withSpan,
  withToolTokens,
} from "@june/core";
import type {
  ContextBudget,
  Envelope,
  IAuditLog,
  IClock,
  ILogger,
  ILoopRunner,
  IMetrics,
  ISkillInjectionRepository,
  IToolCallRepository,
  IToolOffer,
  ITraceSpan,
  LoopEvent,
  Message,
  ModelMessage,
  ModelUsage,
  NewJob,
  Policy,
  Redaction,
  StopReason,
  ToolQuery,
  ToolSelection,
  TurnExtractPayload,
} from "@june/core";
import { ModelError } from "@june/errors";
import { narrowToCeiling } from "@june/guard";
import { LoopFailure } from "@june/loop";
import type { ActiveSpan, Tracer } from "@june/obs";
import { type SessionManager, SessionNotFound, type SessionSummaryTrigger } from "@june/session";

export type TurnErrorCode = "model_unavailable" | "gate4_blocked" | "tool_failed" | "internal";

/** Thrown by a reply guard (Gate 4) or any step to end the Turn with a chosen safe error. */
export class TurnFailure extends Error {
  constructor(
    readonly code: TurnErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "TurnFailure";
  }
}

export type InputGateResult =
  | { readonly action: "allow"; readonly text: string; readonly redactions: readonly Redaction[] }
  | { readonly action: "deny"; readonly message: string };

/** What a reply guard needs from its Turn: the span to nest under and a sink for what it redacted. */
export interface ReplyTurn {
  readonly parent: ITraceSpan;
  onRedactions(redactions: readonly Redaction[]): void;
}

/**
 * Seams for the guardrails. `input` is Gate 1: runs before anything is stored.
 * `reply` is Gate 4: wraps the Turn's whole event stream, so one guard covers the text of every
 * Step in order. Non-text events pass through; text is held back and redacted.
 */
export interface TurnGates {
  input(content: string, envelope: Envelope): Promise<InputGateResult>;
  reply(
    stream: AsyncIterable<LoopEvent>,
    envelope: Envelope,
    turn: ReplyTurn,
  ): AsyncIterable<LoopEvent>;
}

export type TurnEvent =
  /** `tools`: names of the tool definitions offered to the model this Turn (toolset selection); absent on a replay. */
  | {
      readonly event: "meta";
      readonly data: {
        sessionId: string;
        turnId: string;
        traceId: string;
        tools?: readonly string[];
      };
    }
  | { readonly event: "delta"; readonly data: { text: string } }
  /** The model is reasoning. Carries no text; the reasoning itself is never sent. */
  | { readonly event: "thinking"; readonly data: Record<string, never> }
  | {
      readonly event: "tool_call";
      readonly data: { callId: string; tool: string; args: Record<string, unknown> };
    }
  | {
      readonly event: "tool_result";
      readonly data: { callId: string; ok: boolean; output: string };
    }
  /** The Loop waits for `POST /approvals/:approvalId`. `args` are the stored form (redacted, capped). */
  | {
      readonly event: "approval_required";
      readonly data: {
        approvalId: string;
        callId: string;
        tool: string;
        args: Record<string, unknown>;
      };
    }
  | {
      readonly event: "done";
      readonly data: {
        model: string;
        usage: ModelUsage;
        partial: false;
        stopReason: StopReason;
        steps: number;
      };
    }
  | { readonly event: "error"; readonly data: { code: TurnErrorCode; message: string } };

export interface TurnDeps {
  readonly userId: string;
  readonly sessions: SessionManager;
  readonly loop: ILoopRunner & IToolOffer;
  /** The Policy of the user Principal: which tools are offered and the Loop's budgets. */
  readonly policy: Policy;
  readonly toolCalls: IToolCallRepository;
  readonly context: ContextBuilder;
  /** Queues a `session.summarize` job with the reply when it pushes Turns out of the window. Omit for no summaries. */
  readonly summaryTrigger?: SessionSummaryTrigger;
  /** Stores each Skill injection against its Turn. */
  readonly skillInjections?: ISkillInjectionRepository;
  readonly gates: TurnGates;
  readonly audit: IAuditLog;
  readonly tracer: Tracer;
  readonly clock: IClock;
  readonly logger?: ILogger;
  /** Receives `turn.latency_ms`. */
  readonly metrics?: IMetrics;
}

export type StartedTurn =
  | { readonly ok: false; readonly reason: "not_found" | "denied"; readonly error: string }
  | { readonly ok: true; readonly events: AsyncGenerator<TurnEvent> };

const SAFE_MESSAGES: Record<TurnErrorCode, string> = {
  model_unavailable: "The model is unavailable right now.",
  gate4_blocked: "The reply was blocked by a safety check.",
  tool_failed: "A tool call failed unexpectedly.",
  internal: "Something went wrong.",
};

/** Runs everything that can reject a request before a stream starts, then returns the event stream. */
export async function startTurn(
  deps: TurnDeps,
  sessionId: string,
  content: string,
  signal: AbortSignal,
): Promise<StartedTurn> {
  const root = deps.tracer.startSpan("turn");
  const envelope: Envelope = {
    userId: deps.userId,
    sessionId,
    traceId: root.traceId,
    principal: "user",
  };
  try {
    const prepared = await prepare(deps, envelope, root, content);
    if (!prepared.ok) {
      root.end();
      return prepared;
    }
    return { ok: true, events: stream(deps, envelope, root, prepared, signal) };
  } catch (error) {
    root.setError(safeErrorText(error));
    root.end();
    throw error;
  }
}

interface Prepared {
  readonly ok: true;
  readonly text: string;
  readonly redactions: readonly Redaction[];
  readonly history: readonly Message[];
}

async function prepare(
  deps: TurnDeps,
  envelope: Envelope,
  root: ActiveSpan,
  content: string,
): Promise<Prepared | Extract<StartedTurn, { ok: false }>> {
  const history = await traced(deps, root, "session.load", () =>
    deps.sessions.history(envelope.userId, envelope.sessionId),
  ).catch((error: unknown) => (error instanceof SessionNotFound ? null : Promise.reject(error)));
  if (history === null) return { ok: false, reason: "not_found", error: "session not found" };

  const verdict = await traced(deps, root, "gate1", () => deps.gates.input(content, envelope));
  if (verdict.action === "deny") return { ok: false, reason: "denied", error: verdict.message };
  return { ok: true, text: verdict.text, redactions: verdict.redactions, history };
}

/** What the Turn has produced so far; filled in as the model streams so a cut-short reply can still be stored. */
interface ReplyDraft {
  content: string;
  model: string;
  usage: ModelUsage;
  stopReason: StopReason;
  steps: number;
  completed: boolean;
  failure: TurnFailure | undefined;
  readonly redactionBatches: (readonly Redaction[])[];
}

async function* stream(
  deps: TurnDeps,
  envelope: Envelope,
  root: ActiveSpan,
  prepared: Prepared,
  signal: AbortSignal,
): AsyncGenerator<TurnEvent> {
  const draft: ReplyDraft = {
    content: "",
    model: "",
    usage: { inputTokens: 0, outputTokens: 0 },
    stopReason: "end",
    steps: 0,
    completed: false,
    failure: undefined,
    redactionBatches: [],
  };
  const startedAtMs = deps.clock.now().getTime();
  let userMessage: Message | undefined;
  let summaryBudget = 0;
  let skill: SkillMatch | undefined;
  const log = deps.logger?.child({ ...envelope, spanId: root.spanId });
  log?.info("turn.start");
  try {
    const { messages, selection, offered } = await traced(
      deps,
      root,
      "context.build",
      async (span) => {
        const matched = await deps.loop.selectTools(
          deps.policy,
          await toolQuery(deps, envelope, prepared),
          { traceId: envelope.traceId, parent: span },
        );
        const specsFor = (match: SkillMatch | undefined) =>
          deps.loop.offeredSpecs(policyFor(deps.policy, match), selectionFor(matched, match));
        const built = await deps.context.build(prepared.history, prepared.text, {
          envelope,
          parent: root,
          onSkill: (match) => (skill = match),
          toolTokens: (match) => estimateToolSpecsTokens(specsFor(match)),
          maxToolTokens: maxOfferTokens(deps.loop, deps.policy),
        });
        const specs = specsFor(skill);
        const tools = estimateToolSpecsTokens(specs);
        const granted = estimateToolSpecsTokens(
          deps.loop.offeredSpecs(policyFor(deps.policy, skill)),
        );
        recordBudget(span, deps.metrics, withToolTokens(built.budget, tools, granted - tools));
        span.setAttribute("context.window_tokens", built.window.windowTokens);
        span.setAttribute("context.reserve_tokens", built.window.reserveTokens);
        span.setAttribute("tools.selection", selectionFor(matched, skill).mode);
        summaryBudget = built.nextHistoryBudget;
        return {
          messages: built.messages,
          selection: selectionFor(matched, skill),
          offered: specs.map((s) => s.name),
        };
      },
    );
    userMessage = await deps.sessions.appendUser(envelope.userId, envelope.sessionId, {
      content: prepared.text,
      redactions: prepared.redactions,
      traceId: envelope.traceId,
    });
    const turnId = userMessage.id;
    yield {
      event: "meta",
      data: { sessionId: envelope.sessionId, turnId, traceId: envelope.traceId, tools: offered },
    };
    if (skill) await recordInjection(deps, envelope, turnId, skill);
    yield* streamLoop(
      deps,
      envelope,
      root,
      messages,
      turnId,
      signal,
      draft,
      policyFor(deps.policy, skill),
      selection,
    );
  } catch (error) {
    draft.failure = toFailure(error);
    root.setError(draft.failure.code);
    log?.error("turn.failed", { code: draft.failure.code, error: safeErrorText(error) });
  } finally {
    if (userMessage) {
      await finish(
        deps,
        envelope,
        root,
        { history: prepared.history, user: userMessage, summaryBudget },
        {
          content: draft.content,
          redactions: mergeRedactions(draft.redactionBatches),
          partial: !draft.completed,
        },
      );
    } else {
      root.end();
    }
    deps.metrics?.histogram(METRIC.turnLatencyMs, deps.clock.now().getTime() - startedAtMs, {
      outcome: draft.failure ? "failed" : draft.completed ? "completed" : "partial",
    });
  }
  log?.info("turn.end", { completed: draft.completed, steps: draft.steps });
  if (draft.failure) {
    yield {
      event: "error",
      data: { code: draft.failure.code, message: SAFE_MESSAGES[draft.failure.code] },
    };
  } else if (draft.completed) {
    yield {
      event: "done",
      data: {
        model: draft.model,
        usage: draft.usage,
        partial: false,
        stopReason: draft.stopReason,
        steps: draft.steps,
      },
    };
  }
}

/** The Turn's context budget as `context.tokens.<component>` span attributes and one `context.tokens` observation per component. */
function recordBudget(
  span: ITraceSpan,
  metrics: IMetrics | undefined,
  budget: ContextBudget,
): void {
  for (const [key, value] of Object.entries(contextBudgetAttributes(budget)))
    span.setAttribute(key, value);
  for (const component of CONTEXT_COMPONENTS) {
    metrics?.histogram(METRIC.contextTokens, budget.tokens[component], { component });
  }
}

/** With a Skill injected its Tool ceiling decides the toolsets; matching is set aside for that Turn. */
function selectionFor(matched: ToolSelection, skill: SkillMatch | undefined): ToolSelection {
  return skill ? SKILL_TOOLS : matched;
}

/**
 * What toolset selection matches on: the new message and the previous Turn's, and the tools the
 * previous Turn called. A failure to read those calls only loses the carry-over.
 */
async function toolQuery(
  deps: TurnDeps,
  envelope: Envelope,
  prepared: Prepared,
): Promise<ToolQuery> {
  const previous = prepared.history.findLast((m) => m.role === "user");
  if (!previous) return { text: prepared.text };
  const calls = await deps.toolCalls
    .listBySession(envelope.userId, envelope.sessionId)
    .catch((error: unknown) => {
      deps.logger?.warn("tools.carry_over_failed", { error: safeErrorText(error) });
      return [];
    });
  const calledTools = calls
    .filter((c) => c.messageId === previous.id && c.parentToolCallId === null)
    .map((c) => c.tool);
  return { text: prepared.text, previous: previous.content, calledTools };
}

/** With a Skill in context the Grant is the Policy Grant narrowed to the Skill's Tool ceiling; it never widens. */
function policyFor(policy: Policy, skill: SkillMatch | undefined): Policy {
  return skill ? { ...policy, grant: narrowToCeiling(policy.grant, skill.toolCeiling) } : policy;
}

async function recordInjection(
  deps: TurnDeps,
  envelope: Envelope,
  turnId: string,
  skill: SkillMatch,
): Promise<void> {
  await deps.skillInjections?.record({
    userId: envelope.userId,
    turnId,
    traceId: envelope.traceId,
    skillName: skill.name,
    version: skill.version,
    similarity: skill.similarity,
    injectedAt: deps.clock.now().toISOString(),
  });
}

/** Runs the Loop and streams its events through one Gate 4 guard, recording progress in `draft`. */
async function* streamLoop(
  deps: TurnDeps,
  envelope: Envelope,
  root: ActiveSpan,
  messages: readonly ModelMessage[],
  turnId: string,
  signal: AbortSignal,
  draft: ReplyDraft,
  policy: Policy,
  selection: ToolSelection,
): AsyncGenerator<TurnEvent> {
  const loopEvents = deps.loop.run(envelope, messages, policy, signal, root, selection);
  const events = deps.gates.reply(loopEvents, envelope, {
    parent: root,
    onRedactions: (redactions) => draft.redactionBatches.push(redactions),
  });
  const rowIds = new Map<string, string>();
  for await (const event of events) {
    if (signal.aborted) break;
    const out = await handleLoopEvent(deps, envelope, turnId, rowIds, draft, event);
    if (out) yield out;
  }
  draft.completed = !signal.aborted;
}

/** Applies one Loop event to the draft and the store, and returns the SSE event to send, if any. */
async function handleLoopEvent(
  deps: TurnDeps,
  envelope: Envelope,
  turnId: string,
  rowIds: Map<string, string>,
  draft: ReplyDraft,
  event: LoopEvent,
): Promise<TurnEvent | undefined> {
  switch (event.type) {
    case "delta":
      draft.content += event.text;
      return { event: "delta", data: { text: event.text } };
    case "thinking":
      return { event: "thinking", data: {} };
    case "tool_call":
      rowIds.set(event.call.callId, await storeToolCall(deps, envelope, turnId, event));
      return {
        event: "tool_call",
        data: {
          callId: event.call.callId,
          tool: event.call.toolName,
          args: { ...event.call.args },
        },
      };
    case "tool_result": {
      const rowId = rowIds.get(event.callId);
      if (event.ran && rowId) {
        await deps.toolCalls.recordOutcome(envelope.userId, rowId, {
          ...event.result,
          costUsd: event.costUsd ?? 0,
        });
      }
      return {
        event: "tool_result",
        data: { callId: event.callId, ok: event.result.ok, output: event.result.output },
      };
    }
    case "done":
      draft.model = event.model;
      draft.usage = event.usage;
      draft.stopReason = event.stopReason;
      draft.steps = event.steps;
      return undefined;
    case "approval_requested":
      return {
        event: "approval_required",
        data: {
          approvalId: event.approvalId,
          callId: event.callId,
          tool: event.toolName,
          args: { ...event.args },
        },
      };
    case "approval_decided":
      return undefined;
  }
}

async function storeToolCall(
  deps: TurnDeps,
  envelope: Envelope,
  turnId: string,
  { call, verdict, recordId: id }: Extract<LoopEvent, { type: "tool_call" }>,
): Promise<string> {
  await deps.toolCalls.insert({
    id,
    userId: envelope.userId,
    sessionId: envelope.sessionId,
    messageId: turnId,
    parentToolCallId: null,
    callId: call.callId,
    tool: call.toolName,
    args: call.args,
    verdict,
    ok: null,
    output: null,
    costUsd: 0,
    traceId: envelope.traceId,
    createdAt: deps.clock.now().toISOString(),
  });
  return id;
}

/** Sums redaction counts per kind across batches. */
function mergeRedactions(batches: readonly (readonly Redaction[])[]): readonly Redaction[] {
  const counts = new Map<string, number>();
  for (const { kind, count } of batches.flat()) counts.set(kind, (counts.get(kind) ?? 0) + count);
  return [...counts].map(([kind, count]) => ({ kind, count }));
}

/** The Session before this Turn, the Turn's stored user message, and the smallest summary-and-history budget the next Turn can get. */
interface FinishedTurn {
  readonly history: readonly Message[];
  readonly user: Message;
  readonly summaryBudget: number;
}

/**
 * The most tool-definition tokens any Loop of the Policy may be offered: every granted tool (a
 * fallback selection) plus a `tools.load` listing every granted toolset. Sizes the next Turn.
 */
function maxOfferTokens(loop: IToolOffer, policy: Policy): number {
  const nothingSelected: ToolSelection = { mode: "matched", toolsets: [] };
  return (
    estimateToolSpecsTokens(loop.offeredSpecs(policy)) +
    estimateToolSpecsTokens(loop.offeredSpecs(policy, nothingSelected))
  );
}

async function finish(
  deps: TurnDeps,
  envelope: Envelope,
  root: ActiveSpan,
  turn: FinishedTurn,
  reply: { content: string; redactions: readonly Redaction[]; partial: boolean },
): Promise<void> {
  try {
    const summaryJob = await summaryJobFor(deps, envelope, turn, reply.content);
    // The reply and its Extraction, classification and summary jobs commit together, so a crash cannot lose a Turn (ADR-0005).
    await deps.sessions.appendAssistant(
      envelope.userId,
      envelope.sessionId,
      { ...reply, traceId: envelope.traceId },
      [...turnJobs(deps, envelope, turn.user.id), ...(summaryJob ? [summaryJob] : [])],
    );
    if (reply.partial) {
      await deps.audit.append({
        envelope,
        action: "turn.aborted",
        payloadHash: await sha256Hex(reply.content),
        occurredAt: deps.clock.now().toISOString(),
      });
    }
  } finally {
    root.end();
  }
}

/**
 * The `session.summarize` job when this reply pushes Turns out of the window, else null. Reads the
 * summary row only, never calls a model; a failed read means no job, never a lost reply.
 */
async function summaryJobFor(
  deps: TurnDeps,
  envelope: Envelope,
  turn: FinishedTurn,
  reply: string,
): Promise<NewJob | null> {
  if (!deps.summaryTrigger) return null;
  // The reply is not stored yet (it commits with the job), so it is windowed under a placeholder id
  // that no Turn id can equal: only user message ids name a Turn.
  const unstoredReply: Message = {
    ...turn.user,
    id: `${turn.user.id}:unstored-reply`,
    role: "assistant",
    content: reply,
  };
  try {
    return await deps.summaryTrigger.job(
      envelope,
      turn.user.id,
      [...turn.history, turn.user, unstoredReply],
      turn.summaryBudget,
    );
  } catch (error) {
    deps.logger?.warn("session_summary.trigger_failed", { error: safeErrorText(error) });
    return null;
  }
}

/** The worker jobs of a finished Turn: Extraction and Feedback classification (ADR-0005). */
function turnJobs(deps: TurnDeps, envelope: Envelope, turnId: string): readonly NewJob[] {
  const payload: TurnExtractPayload = {
    userId: envelope.userId,
    sessionId: envelope.sessionId,
    turnId,
    traceId: envelope.traceId,
    principal: envelope.principal,
  };
  const now = deps.clock.now().getTime();
  const job = (id: string, kind: string): NewJob => ({
    id,
    kind,
    payload: JSON.stringify(payload),
    maxAttempts: TURN_JOB_MAX_ATTEMPTS,
    runAt: now,
    now,
  });
  return [
    job(turnExtractJobId(turnId), TURN_EXTRACT_JOB),
    job(feedbackClassifyJobId(turnId), FEEDBACK_CLASSIFY_JOB),
  ];
}

function toFailure(error: unknown): TurnFailure {
  if (error instanceof TurnFailure) return error;
  if (error instanceof ModelError) return new TurnFailure("model_unavailable", error.message);
  if (error instanceof LoopFailure) return new TurnFailure("tool_failed", error.message);
  return new TurnFailure("internal", "internal error");
}

const traced = <T>(
  deps: TurnDeps,
  root: ActiveSpan,
  name: string,
  run: (span: ITraceSpan) => Promise<T>,
): Promise<T> => withSpan(deps.tracer, name, { parent: root }, run);
