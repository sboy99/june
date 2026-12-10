import type { Chunk, IModelGateway, ModelRequest, Tier } from "../core";

export type FakeStep = Chunk | { readonly delayMs: number } | { readonly fail: Error };

export interface FakeCall {
  readonly request: ModelRequest;
  readonly tier: Tier;
}

/**
 * Scripted gateway for tests and evals: emits chunks, waits, or fails, in order.
 * Built with `steps`, each `stream` call plays the next Step (text and tool calls) of a conversation.
 */
export class FakeModelGateway implements IModelGateway {
  readonly calls: FakeCall[] = [];
  private nextStep = 0;

  /** One script, replayed on every `stream` call. Prefer `steps` for multi-Step conversations. */
  constructor(
    private readonly script: readonly FakeStep[],
    private readonly stepScripts?: readonly (readonly FakeStep[])[],
  ) {}

  /** One script per Step: the first `stream` call plays the first, and so on. */
  public static steps(stepScripts: readonly (readonly FakeStep[])[]): FakeModelGateway {
    return new FakeModelGateway([], stepScripts);
  }

  public async *stream(request: ModelRequest, tier: Tier): AsyncGenerator<Chunk> {
    this.calls.push({ request, tier });
    for (const step of this.scriptForCall()) {
      if ("fail" in step) throw step.fail;
      if ("delayMs" in step) {
        await Bun.sleep(step.delayMs);
        continue;
      }
      yield step;
    }
  }

  private scriptForCall(): readonly FakeStep[] {
    if (this.stepScripts === undefined) return this.script;
    const script = this.stepScripts[this.nextStep];
    if (script === undefined) throw new Error("FakeModelGateway script exhausted");
    this.nextStep += 1;
    return script;
  }
}
