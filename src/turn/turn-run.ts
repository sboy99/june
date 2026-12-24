import { recordedOutcome } from "@june/contracts/tool-calls";
import { createToolCallRecorder, mergeRedactions, resolveTools } from "@june/core";
import type {
  Message,
  Redaction,
  SkillMatch,
  StopReason,
  TurnInput,
  TurnOutput,
  TurnReport,
} from "@june/core";

import type { TurnContextResult, TurnRunnerDeps } from "./types.ts";

/** One Turn: builds the context, stores the user message, then runs the Loop. */
export class TurnRun {
  private userMessage: Message | undefined;
  private content = "";
  private stopReason: StopReason = "end";
  private nextHistoryBudget = 0;
  private completed = false;
  private redactionBatches: readonly (readonly Redaction[])[] = [];
  private deniedCountsByTool: ReadonlyMap<string, number> = new Map();

  constructor(
    private readonly deps: TurnRunnerDeps,
    private readonly turn: TurnInput,
  ) {}

  public async *events(): AsyncGenerator<TurnOutput> {
    const { envelope, input, history, policy, parent } = this.turn;
    const built = await this.deps.context.build(history, input.text, { envelope, parent, policy });
    this.nextHistoryBudget = built.nextHistoryBudget;
    const turnId = await this.storeUserMessage();
    yield { type: "turn_started", turnId, tools: built.tools?.specs ?? [] };
    if (built.skill) await this.recordInjection(turnId, built.skill);
    yield* this.runLoop(turnId, built);
  }

  public report(): TurnReport {
    return {
      userMessage: this.userMessage,
      content: this.content,
      redactions: mergeRedactions(this.redactionBatches),
      stopReason: this.stopReason,
      nextHistoryBudget: this.nextHistoryBudget,
      completed: this.completed,
      deniedCountsByTool: this.deniedCountsByTool,
    };
  }

  private countDenied(toolName: string): void {
    const count = this.deniedCountsByTool.get(toolName) ?? 0;
    this.deniedCountsByTool = new Map(this.deniedCountsByTool).set(toolName, count + 1);
  }

  /** Stores the user message and returns the Turn id (the message's id). */
  private async storeUserMessage(): Promise<string> {
    const { envelope, input, parent } = this.turn;
    this.userMessage = await this.deps.sessions.appendUser(
      envelope.userId,
      envelope.sessionId,
      { content: input.text, redactions: input.redactions, traceId: envelope.traceId },
      parent,
    );
    return this.userMessage.id;
  }

  private async recordInjection(turnId: string, skill: SkillMatch): Promise<void> {
    const { envelope } = this.turn;
    await this.deps.skillInjections?.record({
      userId: envelope.userId,
      turnId,
      traceId: envelope.traceId,
      skillName: skill.name,
      version: skill.version,
      similarity: skill.similarity,
      injectedAt: this.deps.clock.now().toISOString(),
    });
  }

  private async *runLoop(turnId: string, built: TurnContextResult): AsyncGenerator<TurnOutput> {
    const { envelope, signal, parent } = this.turn;
    // Tools the context build selected already have "Skill wins" applied.
    const { policy, selection } =
      built.tools ??
      resolveTools(this.turn.policy, undefined, built.skill, this.deps.narrowToCeiling);
    const loopEvents = this.deps.loop.run(
      envelope,
      built.messages,
      policy,
      signal,
      parent,
      selection,
    );
    const events = this.deps.gates.reply(loopEvents, envelope, {
      parent,
      onRedactions: (redactions) => {
        this.redactionBatches = [...this.redactionBatches, redactions];
      },
    });
    const recorder = createToolCallRecorder(
      this.deps.toolCalls,
      this.deps.clock,
      {
        envelope,
        messageId: turnId,
        parentToolCallId: null,
      },
      recordedOutcome,
    );
    for await (const event of events) {
      // A tool already running when the Turn was cancelled still ran: its outcome is kept.
      if (signal.aborted && event.type !== "tool_result") break;
      if (event.type === "delta") this.content += event.text;
      else if (event.type === "done") this.stopReason = event.stopReason;
      else {
        if (event.type === "tool_call" && event.verdict === "deny")
          this.countDenied(event.call.toolName);
        await recorder.record(event);
      }
      yield event;
    }
    this.completed = !signal.aborted;
  }
}
