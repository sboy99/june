import type { IClock, IIdempotencyStore } from "@june/core";

export interface DedupeConfig {
  /** How long a key is remembered, in milliseconds. */
  readonly ttlMs: number;
}

export type DedupeDecision =
  /** First sight of the key: run the Turn, then call `finish`. */
  | { readonly kind: "fresh" }
  /** The first request is still streaming: answer 409. */
  | { readonly kind: "running" }
  /** The key already ran: return that Turn's result and run nothing. */
  | { readonly kind: "replay"; readonly sessionId: string; readonly turnId: string };

/** Makes a retried message request run its Turn once, keyed by the client's `Idempotency-Key` header. */
export class InboundDeduper {
  constructor(
    private readonly store: IIdempotencyStore,
    private readonly clock: IClock,
    private readonly config: DedupeConfig,
  ) {}

  public async begin(userId: string, key: string, sessionId: string): Promise<DedupeDecision> {
    const claim = await this.store.claim(
      userId,
      key,
      sessionId,
      this.clock.now().getTime(),
      this.config.ttlMs,
    );
    if (claim.status === "claimed") return { kind: "fresh" };
    if (claim.status === "running") return { kind: "running" };
    return { kind: "replay", sessionId: claim.sessionId, turnId: claim.turnId };
  }

  /** Records the Turn the key produced; with none (the request was rejected early) the key is freed for a retry. */
  public async finish(userId: string, key: string, turnId: string | undefined): Promise<void> {
    if (turnId === undefined) await this.store.release(userId, key);
    else await this.store.complete(userId, key, turnId);
  }

  /** Deletes entries past their TTL. The worker calls this on its lifecycle runner. */
  public prune(): Promise<number> {
    return this.store.prune(this.clock.now().getTime() - this.config.ttlMs);
  }
}
