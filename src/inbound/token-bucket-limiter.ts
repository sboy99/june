import type { IClock } from "@june/core";

const MS_PER_MINUTE = 60_000;
const MS_PER_SECOND = 1_000;

export interface RateLimits {
  /** Steady refill rate, requests per minute. */
  readonly perMinute: number;
  /** Bucket size: how many requests may arrive at once. */
  readonly burst: number;
}

export type RateDecision =
  { readonly allowed: true } | { readonly allowed: false; readonly retryAfterSeconds: number };

interface Bucket {
  readonly tokens: number;
  readonly at: number;
}

/** An in-memory token bucket per user. Each request takes one token; tokens refill at `perMinute` up to `burst`. */
export class TokenBucketLimiter {
  private buckets = new Map<string, Bucket>();

  constructor(
    private readonly limits: RateLimits,
    private readonly clock: IClock,
  ) {}

  public take(userId: string): RateDecision {
    const now = this.clock.now().getTime();
    const bucket = this.refilled(this.buckets.get(userId), now);
    if (bucket.tokens >= 1) {
      this.buckets.set(userId, { tokens: bucket.tokens - 1, at: now });
      return { allowed: true };
    }
    this.buckets.set(userId, bucket);
    const missing = 1 - bucket.tokens;
    const retryMs = (missing * MS_PER_MINUTE) / this.limits.perMinute;
    return { allowed: false, retryAfterSeconds: Math.ceil(retryMs / MS_PER_SECOND) };
  }

  private refilled(bucket: Bucket | undefined, now: number): Bucket {
    if (!bucket) return { tokens: this.limits.burst, at: now };
    const earned = ((now - bucket.at) * this.limits.perMinute) / MS_PER_MINUTE;
    return { tokens: Math.min(this.limits.burst, bucket.tokens + earned), at: now };
  }
}
