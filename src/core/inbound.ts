/** What `claim` found for an Idempotency key. */
export type IdempotencyClaim =
  /** The key was new and is now held by the caller. */
  | { readonly status: "claimed" }
  /** Another request holds the key and its Turn has not finished. */
  | { readonly status: "running" }
  /** The key already ran; this is the Turn it produced. */
  | { readonly status: "completed"; readonly sessionId: string; readonly turnId: string };

/** Stores Idempotency keys per user. An entry older than `ttlMs` counts as absent. */
export interface IIdempotencyStore {
  /** Atomically takes the key, or reports who has it. */
  claim(
    userId: string,
    key: string,
    sessionId: string,
    nowMs: number,
    ttlMs: number,
  ): Promise<IdempotencyClaim>;
  /** Records the Turn the key produced, so later requests replay it. */
  complete(userId: string, key: string, turnId: string): Promise<void>;
  /** Frees a key whose request produced no Turn, so the client may retry it. */
  release(userId: string, key: string): Promise<void>;
  /** Deletes entries created before `createdBeforeMs`; returns how many. */
  prune(createdBeforeMs: number): Promise<number>;
}

export interface NewApiToken {
  readonly id: string;
  readonly userId: string;
  /** SHA-256 hex of the plaintext token. The plaintext is never stored. */
  readonly tokenHash: string;
  readonly createdAt: string;
}

/** The API token table. Holds hashes only. */
export interface IApiTokenRepository {
  insert(token: NewApiToken): Promise<void>;
  /** Revokes one token; false when no such active token exists. */
  revoke(id: string, revokedAt: string): Promise<boolean>;
  findActiveByHash(
    tokenHash: string,
  ): Promise<{ readonly id: string; readonly userId: string } | null>;
  countActive(): Promise<number>;
}
