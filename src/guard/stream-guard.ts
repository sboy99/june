import type { Envelope, Redaction } from "@june/core";

import type { GuardPipeline } from "./guard-pipeline.ts";
import { redactionMarker } from "./pattern-redactor.ts";

/** Reply text kept back from the client so a secret still arriving can be recognised before it leaves. */
export const HOLDBACK_CHARS = 64;
/** Already-released text kept for detection only, to notice a secret that began before the holdback. */
const RELEASED_CONTEXT_CHARS = 4096;

/** A secret began to leave before it could be recognised; the stream cannot continue safely. */
export class StreamBlockedError extends Error {
  constructor() {
    super("reply blocked: a secret had already begun to leave");
    this.name = "StreamBlockedError";
  }
}

/** Anything with a `type`; only `delta` items carry text the guard inspects. */
export interface StreamItem {
  readonly type: string;
}

export interface DeltaItem {
  readonly type: "delta";
  readonly text: string;
}

const isDelta = (item: StreamItem): item is DeltaItem => item.type === "delta";

interface Settled {
  readonly deferred: boolean;
  readonly text: string;
}

/**
 * Gate 4: wraps a model stream, holds back the last HOLDBACK_CHARS and re-checks the held window
 * on every delta. A secret wholly inside held text is redacted; a secret that overlaps text already
 * released ends the stream with `StreamBlockedError`. Non-text chunks pass straight through.
 */
export class StreamGuard {
  constructor(private readonly gate: GuardPipeline) {}

  /** `onRedactions` is called with the kinds and counts each time held reply text is redacted. */
  public async *guard<T extends StreamItem>(
    stream: AsyncIterable<T>,
    envelope: Envelope,
    onRedactions: (redactions: readonly Redaction[]) => void = () => {},
  ): AsyncGenerator<T | DeltaItem> {
    let released = ""; // recent text already sent
    let held = ""; // text not yet sent
    for await (const chunk of stream) {
      if (!isDelta(chunk)) {
        yield chunk;
        continue;
      }
      held += chunk.text;
      const settled = await this.settle(released, held, envelope, false, onRedactions);
      if (settled.deferred) continue;
      held = settled.text;
      const cut = Math.max(0, held.length - HOLDBACK_CHARS);
      if (cut === 0) continue;
      const out = held.slice(0, cut);
      held = held.slice(cut);
      released = (released + out).slice(-RELEASED_CONTEXT_CHARS);
      yield { type: "delta", text: out };
    }
    const final = await this.settle(released, held, envelope, true, onRedactions);
    if (final.text.length > 0) yield { type: "delta", text: final.text };
  }

  /**
   * Redacts `held`. A match that reaches the end of the held text may still be growing, so unless
   * the stream is over it is deferred: nothing is released and the text is left unredacted.
   */
  private async settle(
    released: string,
    held: string,
    envelope: Envelope,
    final: boolean,
    onRedactions: (redactions: readonly Redaction[]) => void,
  ): Promise<Settled> {
    const window = released + held;
    const verdict = this.gate.inspect(window);
    if (verdict.action === "allow") return { deferred: false, text: held };
    const input = { gate: 4 as const, envelope, content: window };
    if (verdict.action !== "redact" || !verdict.content.startsWith(released)) {
      await this.gate.record(input, { action: "deny", reason: "reply secret had begun to leave" });
      throw new StreamBlockedError();
    }
    const stillGrowing = verdict.redactions.some((r) =>
      verdict.content.endsWith(redactionMarker(r.kind)),
    );
    if (!final && stillGrowing) return { deferred: true, text: held };
    await this.gate.record(input, verdict);
    onRedactions(verdict.redactions);
    return { deferred: false, text: verdict.content.slice(released.length) };
  }
}
