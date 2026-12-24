/** One row of the change log: a `GET /events` event's `type`, and its other fields. */
export interface LiveEventRecord {
  /** Grows with every row and is never reused. */
  readonly seq: number;
  readonly type: string;
  readonly payload: Readonly<Record<string, unknown>>;
}

/**
 * The log of changes a client should hear about, written by the database itself as the rows change,
 * whichever process changes them. A notification log with no delivery guarantee (ADR-0015).
 */
export interface ILiveEventLog {
  /** The newest position, 0 when the log is empty. */
  latest(): Promise<number>;
  /** The user's rows after `seq`, oldest first. */
  after(userId: string, seq: number, limit: number): Promise<readonly LiveEventRecord[]>;
  /** Removes the rows older than `before` (epoch ms). Returns how many. */
  prune(before: number): Promise<number>;
}
