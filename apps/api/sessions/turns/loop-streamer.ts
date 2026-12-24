import { createToolCallRecorder } from "@june/core";
import type {
  Envelope,
  LoopEvent,
  ModelMessage,
  Policy,
  ToolCallRecorder,
  ToolSelection,
} from "@june/core";
import type { ActiveSpan } from "@june/obs";

import { askWords } from "../../shared/ask-words.ts";
import type { TurnDeps } from "./deps.ts";
import type { TurnEvent } from "./events.ts";
import type { ReplyDraft } from "./reply-draft.ts";

/** What one Loop run needs besides the Turn's collaborators. */
export interface LoopRun {
  readonly messages: readonly ModelMessage[];
  readonly turnId: string;
  readonly signal: AbortSignal;
  readonly policy: Policy;
  readonly selection: ToolSelection;
}

/** Runs the Loop and streams its events through one Gate 4 guard, recording progress in the draft. */
export class LoopStreamer {
  constructor(
    private readonly deps: TurnDeps,
    private readonly envelope: Envelope,
    private readonly root: ActiveSpan,
    private readonly draft: ReplyDraft,
  ) {}

  public async *run(run: LoopRun): AsyncGenerator<TurnEvent> {
    const loopEvents = this.deps.loop.run(
      this.envelope,
      run.messages,
      run.policy,
      run.signal,
      this.root,
      run.selection,
    );
    const events = this.deps.gates.reply(loopEvents, this.envelope, {
      parent: this.root,
      onRedactions: (redactions) => this.draft.addRedactions(redactions),
    });
    const recorder = createToolCallRecorder(this.deps.toolCalls, this.deps.clock, {
      envelope: this.envelope,
      messageId: run.turnId,
      parentToolCallId: null,
    });
    for await (const event of events) {
      // A tool already running when the Turn was cancelled still ran: its outcome is kept.
      if (run.signal.aborted && event.type !== "tool_result") break;
      const out = await this.handle(recorder, event);
      if (out) yield out;
    }
    this.draft.finish(run.signal.aborted);
  }

  /** Applies one Loop event to the draft and the store, and returns the SSE event to send, if any. */
  private async handle(
    recorder: ToolCallRecorder,
    event: LoopEvent,
  ): Promise<TurnEvent | undefined> {
    switch (event.type) {
      case "delta":
        this.draft.appendText(event.text);
        return { event: "delta", data: { text: event.text } };
      case "thinking":
        return { event: "thinking", data: {} };
      case "tool_call":
        await recorder.record(event);
        return {
          event: "tool_call",
          data: {
            callId: event.call.callId,
            tool: event.call.toolName,
            args: { ...event.call.args },
          },
        };
      case "tool_result":
        await recorder.record(event);
        return {
          event: "tool_result",
          data: { callId: event.callId, ok: event.result.ok, output: event.result.output },
        };
      case "done":
        this.draft.recordDone(event);
        return undefined;
      case "approval_requested":
        return {
          event: "approval_required",
          data: {
            approvalId: event.approvalId,
            callId: event.callId,
            tool: event.toolName,
            args: { ...event.args },
            ...askWords(event.toolName, event.args),
          },
        };
      case "approval_decided":
        return undefined;
    }
  }
}
