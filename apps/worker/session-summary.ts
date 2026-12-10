import { createSummaryGate3 } from "@app/api/shared/gates.ts";
import type { IAuditLog, IClock, IEventBus, IModelGateway, IPromptRegistry } from "@june/core";
import { SessionSummarizer } from "@june/session";
import { type JuneDb, SqliteMessageRepository, SqliteSessionSummaryRepository } from "@june/store";

/** What the worker needs to keep Session summaries. Optional: a worker without it leaves `session.summarize` jobs pending. */
export interface SessionSummaryDeps {
  /** Its `small` Tier writes the summary. */
  readonly gateway: IModelGateway;
  /** Holds the `session-summary` prompt. */
  readonly prompts: IPromptRegistry;
  /** `JUNE_SUMMARY_TOKENS`. */
  readonly summaryTokens: number;
}

interface Collaborators {
  readonly db: JuneDb;
  readonly audit: IAuditLog;
  readonly events: IEventBus;
  readonly clock: IClock;
}

/** Builds the `session.summarize` handler over the real store and the summary's Gate 3; the worker and the evals share it. */
export function createSessionSummarizer(
  deps: SessionSummaryDeps,
  { db, audit, events, clock }: Collaborators,
): SessionSummarizer {
  return new SessionSummarizer({
    gateway: deps.gateway,
    prompts: deps.prompts,
    messages: new SqliteMessageRepository(db),
    summaries: new SqliteSessionSummaryRepository(db),
    gate: createSummaryGate3({ audit, events, clock }),
    clock,
    config: { summaryTokens: deps.summaryTokens },
  });
}
