import type { ContextBuilder, SkillMatch } from "@june/context";
import {
  CONTEXT_COMPONENTS,
  type ContextBudget,
  contextBudgetAttributes,
  type Envelope,
  type IMetrics,
  type ITraceSpan,
  type Message,
  METRIC,
  type ModelMessage,
  safeErrorText,
  SPAN_NAME,
} from "@june/core";
import type { ActiveSpan } from "@june/obs";

import type { TurnDeps } from "./deps.ts";
import { SAFE_MESSAGES, toFailure } from "./errors.ts";
import type { TurnEvent } from "./events.ts";
import { TurnFinalizer } from "./finalizer.ts";
import { LoopStreamer } from "./loop-streamer.ts";
import type { Prepared } from "./preparer.ts";
import { ReplyDraft } from "./reply-draft.ts";
import { ToolQueryBuilder } from "./tool-query.ts";
import { traced } from "./traced.ts";

type BuiltTools = NonNullable<Awaited<ReturnType<ContextBuilder["build"]>>["tools"]>;

interface BuiltContext {
  readonly messages: readonly ModelMessage[];
  readonly tools: BuiltTools;
}

/** One Turn's event stream: builds the context, stores the user message, runs the Loop, then stores the reply. */
export class TurnStream {
  private readonly draft = new ReplyDraft();
  private readonly streamer: LoopStreamer;
  private readonly finalizer: TurnFinalizer;
  private readonly toolQueries: ToolQueryBuilder;
  private userMessage: Message | undefined;
  private summaryBudget = 0;
  private skill: SkillMatch | undefined;

  constructor(
    private readonly deps: TurnDeps,
    private readonly envelope: Envelope,
    private readonly root: ActiveSpan,
    private readonly prepared: Prepared,
    private readonly signal: AbortSignal,
  ) {
    this.streamer = new LoopStreamer(deps, envelope, root, this.draft);
    this.finalizer = new TurnFinalizer(deps, envelope, root);
    this.toolQueries = new ToolQueryBuilder(deps.toolCalls, deps.logger);
  }

  public async *run(): AsyncGenerator<TurnEvent> {
    const startedAtMs = this.deps.clock.now().getTime();
    const log = this.deps.logger?.child({
      ...this.envelope,
      spanId: this.root.spanId,
    });
    log?.info("turn.start");
    try {
      const { messages, tools } = await this.buildContext();
      const turnId = await this.storeUserMessage();
      yield {
        event: "meta",
        data: {
          sessionId: this.envelope.sessionId,
          turnId,
          traceId: this.envelope.traceId,
          tools: tools.specs.map((s) => s.name),
        },
      };
      await this.recordInjection(turnId);
      yield* this.streamer.run({
        messages,
        turnId,
        signal: this.signal,
        policy: tools.policy,
        selection: tools.selection,
      });
    } catch (error) {
      const failure = toFailure(error);
      this.draft.fail(failure);
      this.root.setError(failure.code);
      log?.error("turn.failed", {
        code: failure.code,
        error: safeErrorText(error),
      });
    } finally {
      await this.conclude(startedAtMs);
    }
    log?.info("turn.end", {
      completed: this.draft.completed,
      steps: this.draft.steps,
    });
    yield this.closingEvent();
  }

  private buildContext(): Promise<BuiltContext> {
    return traced(this.deps, this.root, "context.build", async (span) => {
      const built = await this.deps.context.build(this.prepared.history, this.prepared.text, {
        envelope: this.envelope,
        parent: this.root,
        policy: this.deps.policy,
        toolQuery: await this.toolQueries.build(
          this.envelope,
          this.prepared.history,
          this.prepared.text,
        ),
        toolsParent: span,
      });
      if (!built.tools)
        throw new Error(
          "context built without tools: the builder needs a toolOffer and narrowToCeiling",
        );
      this.skill = built.skill;
      recordBudget(span, this.deps.metrics, built.budget);
      span.setAttribute("context.window_tokens", built.window.windowTokens);
      span.setAttribute("context.reserve_tokens", built.window.reserveTokens);
      span.setAttribute("tools.selection", built.tools.selection.mode);
      this.summaryBudget = built.nextHistoryBudget;
      return { messages: built.messages, tools: built.tools };
    });
  }

  /** Stores the user message and returns the Turn id (the message's id). */
  private async storeUserMessage(): Promise<string> {
    this.userMessage = await traced(this.deps, this.root, SPAN_NAME.messageStore, () =>
      this.deps.sessions.appendUser(this.envelope.userId, this.envelope.sessionId, {
        content: this.prepared.text,
        redactions: this.prepared.redactions,
        traceId: this.envelope.traceId,
      }),
    );
    return this.userMessage.id;
  }

  private async recordInjection(turnId: string): Promise<void> {
    const skill = this.skill;
    if (!skill) return;
    await this.deps.skillInjections?.record({
      userId: this.envelope.userId,
      turnId,
      traceId: this.envelope.traceId,
      skillName: skill.name,
      version: skill.version,
      similarity: skill.similarity,
      injectedAt: this.deps.clock.now().toISOString(),
    });
  }

  /** Stores the reply when the user message was stored, else just ends the span; then records latency. */
  private async conclude(startedAtMs: number): Promise<void> {
    if (this.userMessage) {
      await this.finalizer.finish(
        {
          history: this.prepared.history,
          user: this.userMessage,
          summaryBudget: this.summaryBudget,
        },
        {
          content: this.draft.content,
          redactions: this.draft.mergedRedactions(),
          partial: !this.draft.completed,
        },
      );
    } else {
      this.root.end();
    }
    this.deps.metrics?.histogram(
      METRIC.turnLatencyMs,
      this.deps.clock.now().getTime() - startedAtMs,
      { outcome: this.draft.outcome },
    );
  }

  /** The last SSE event: `error` on failure, else `done`, marked cancelled when the Turn was cut short. */
  private closingEvent(): TurnEvent {
    const { failure } = this.draft;
    if (failure) {
      return {
        event: "error",
        data: { code: failure.code, message: SAFE_MESSAGES[failure.code] },
      };
    }
    if (this.draft.completed) return { event: "done", data: this.draft.doneData() };
    return { event: "done", data: { partial: true, stopReason: "cancelled" } };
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
    metrics?.histogram(METRIC.contextTokens, budget.tokens[component], {
      component,
    });
  }
}
