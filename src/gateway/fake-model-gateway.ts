import type { Chunk, IModelGateway, ModelRequest, Tier } from "../core/index.ts";

export type FakeStep = Chunk | { readonly delayMs: number } | { readonly fail: Error };

export interface FakeCall {
  readonly request: ModelRequest;
  readonly tier: Tier;
}

/** Scripted gateway for tests and evals: emits chunks, waits, or fails, in order. */
export class FakeModelGateway implements IModelGateway {
  readonly calls: FakeCall[] = [];

  constructor(private readonly script: readonly FakeStep[]) {}

  async *stream(request: ModelRequest, tier: Tier): AsyncGenerator<Chunk> {
    this.calls.push({ request, tier });
    for (const step of this.script) {
      if ("fail" in step) throw step.fail;
      if ("delayMs" in step) {
        await Bun.sleep(step.delayMs);
        continue;
      }
      yield step;
    }
  }
}
