import type { LoopEvent, ModelUsage, Redaction, StopReason } from "@june/core";

import type { TurnFailure } from "./errors.ts";

export type TurnOutcome = "failed" | "completed" | "partial";

/** What the Turn has produced so far; filled in as the model streams so a cut-short reply can still be stored. */
export class ReplyDraft {
  private text = "";
  private model = "";
  private usage: ModelUsage = { inputTokens: 0, outputTokens: 0 };
  private stopReason: StopReason = "end";
  private stepCount = 0;
  private finished = false;
  private error: TurnFailure | undefined;
  private readonly redactionBatches: (readonly Redaction[])[] = [];

  public get content(): string {
    return this.text;
  }

  public get completed(): boolean {
    return this.finished;
  }

  public get failure(): TurnFailure | undefined {
    return this.error;
  }

  public get steps(): number {
    return this.stepCount;
  }

  public get outcome(): TurnOutcome {
    if (this.error) return "failed";
    return this.finished ? "completed" : "partial";
  }

  public appendText(text: string): void {
    this.text += text;
  }

  public addRedactions(redactions: readonly Redaction[]): void {
    this.redactionBatches.push(redactions);
  }

  /** Takes the model, usage, stop reason and step count from the Loop's `done` event. */
  public recordDone(event: Extract<LoopEvent, { type: "done" }>): void {
    this.model = event.model;
    this.usage = event.usage;
    this.stopReason = event.stopReason;
    this.stepCount = event.steps;
  }

  /** The Loop ran to its end; `aborted` is true when the client cut the stream short. */
  public finish(aborted: boolean): void {
    this.finished = !aborted;
  }

  public fail(failure: TurnFailure): void {
    this.error = failure;
  }

  /** Sums redaction counts per kind across batches. */
  public mergedRedactions(): readonly Redaction[] {
    const counts = new Map<string, number>();
    for (const { kind, count } of this.redactionBatches.flat())
      counts.set(kind, (counts.get(kind) ?? 0) + count);
    return [...counts].map(([kind, count]) => ({ kind, count }));
  }

  /** The `done` payload for the client. */
  public doneData(): {
    model: string;
    usage: ModelUsage;
    partial: false;
    stopReason: StopReason;
    steps: number;
  } {
    return {
      model: this.model,
      usage: this.usage,
      partial: false,
      stopReason: this.stopReason,
      steps: this.stepCount,
    };
  }
}
