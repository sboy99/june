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

  /**
   * One script per Step for each scripted message: a call plays the Step the last user message has
   * reached, so concurrent conversations do not disturb each other. Any other call plays `fallback`.
   */
  public static byMessage(
    scripts: ReadonlyMap<string, readonly (readonly FakeStep[])[]>,
    fallback: readonly FakeStep[],
  ): FakeModelGateway {
    return new FakeModelGateway(fallback, undefined, scripts);
  }

  /** One script, replayed on every `stream` call. Prefer `steps` for multi-Step conversations. */
  constructor(
    private readonly script: readonly FakeStep[],
    private readonly stepScripts?: readonly (readonly FakeStep[])[],
    private readonly messageScripts?: ReadonlyMap<string, readonly (readonly FakeStep[])[]>,
  ) {}

  /** One script per Step: the first `stream` call plays the first, and so on. */
  public static steps(stepScripts: readonly (readonly FakeStep[])[]): FakeModelGateway {
    return new FakeModelGateway([], stepScripts);
  }

  public async *stream(request: ModelRequest, tier: Tier): AsyncGenerator<Chunk> {
    this.calls.push({ request, tier });
    for (const step of this.scriptForCall(request)) {
      if ("fail" in step) throw step.fail;
      if ("delayMs" in step) {
        await Bun.sleep(step.delayMs);
        continue;
      }
      yield step;
    }
  }

  private scriptForCall({ messages }: ModelRequest): readonly FakeStep[] {
    if (this.messageScripts !== undefined) {
      const at = messages.findLastIndex((message) => message.role === "user");
      const taken = messages.slice(at + 1).filter((message) => message.role === "assistant");
      const steps = this.messageScripts.get(messages[at]?.content ?? "");
      return steps?.[taken.length] ?? this.script;
    }
    if (this.stepScripts === undefined) return this.script;
    const script = this.stepScripts[this.nextStep];
    if (script === undefined) throw new Error("FakeModelGateway script exhausted");
    this.nextStep += 1;
    return script;
  }
}
