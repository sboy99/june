import type { NewMemory } from "@june/core";

const DAY_MS = 86_400_000;
/** The longest a Semantic memory may be marked temporary for. */
export const SEMANTIC_MAX_TTL_DAYS = 365;

/**
 * Sets a Memory's expiry. Episodic: `episodicTtlDays` from now, whatever was proposed.
 * Semantic: none, or the proposed expiry capped at one year (an unreadable one gets the cap).
 */
export class TtlPolicy {
  constructor(private readonly episodicTtlDays: number) {}

  expiresAt(memory: NewMemory, now: string): string | null {
    const nowMs = Date.parse(now);
    if (memory.kind === "episodic") return daysAfter(nowMs, this.episodicTtlDays);
    if (memory.expiresAt == null) return null;
    const capMs = nowMs + SEMANTIC_MAX_TTL_DAYS * DAY_MS;
    const proposedMs = Date.parse(memory.expiresAt);
    return new Date(Number.isNaN(proposedMs) ? capMs : Math.min(proposedMs, capMs)).toISOString();
  }
}

const daysAfter = (fromMs: number, days: number): string => new Date(fromMs + days * DAY_MS).toISOString();
