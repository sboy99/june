import { MAX_TONE_HINT_TOKENS } from "@june/affect";
import type { RecallConfig, SkillUseConfig } from "@june/config";
import { ContextBuilder, SkillMatcher, type SoulProvider } from "@june/context";
import { charsToTokens } from "@june/core";
import type {
  ContextWindow,
  IClock,
  IEmbedder,
  IMemoryRepository,
  ISessionSummaryReader,
  ISkillRepository,
  ISkillStore,
  IToneSource,
  ITracer,
} from "@june/core";
import { ActiveVersionCache, MemoryRecall } from "@june/memory";
import { SessionSummaryTrigger } from "@june/session";

export interface ContextDeps {
  readonly soul: SoulProvider;
  /** The `main` Tier window the history budget is derived from. */
  readonly window: ContextWindow;
  readonly recall: RecallConfig;
  readonly memories: IMemoryRepository;
  readonly embedder: IEmbedder;
  readonly tracer: ITracer;
  /** Source of the one tone hint after the Soul (Affect). Omit for no hint. */
  readonly tone?: IToneSource;
  /** Active Skills guide a Turn (Context builder v3). Omit for a builder that never injects one. */
  readonly skills?: {
    readonly repository: Pick<ISkillRepository, "listByUser" | "listVersions">;
    /** Read-only access to the skills git repo. */
    readonly files: Pick<ISkillStore, "read">;
    readonly config: SkillUseConfig;
  };
  /** Session summaries (decision 4): the block before the history, and the trigger that queues a refresh. Omit for none. */
  readonly summary?: {
    readonly summaries: ISessionSummaryReader;
    /** `JUNE_SUMMARY_TOKENS`. */
    readonly tokens: number;
  };
  readonly clock: IClock;
  /** The longest message Gate 1 lets through (`JUNE_INPUT_MAX_CHARS`); the next Turn is budgeted for it. */
  readonly inputMaxChars: number;
  /** Told when an optional context block fails and a Turn goes on without it. */
  readonly warn?: (message: string) => void;
  /** Overrides the active-version cache TTL (tests). */
  readonly versionTtlMs?: number;
}

export interface MemoryContextParts {
  readonly context: ContextBuilder;
  readonly reader: MemoryRecall;
  /** The API's cache of the active Embedding version; `invalidate()` forces the next Turn to re-read `kv`. */
  readonly versions: ActiveVersionCache;
  /** Present with `summary`: the Turn's seam that queues `session.summarize` with the reply. */
  readonly summaryTrigger?: SessionSummaryTrigger;
}

/** ContextBuilder v3 (Soul, tone, active Skill, Memories) over `MemoryRecall`. Shared by `main.ts` and the evals so both use production wiring. */
export function createContext({
  soul,
  window,
  recall,
  memories,
  embedder,
  tracer,
  tone,
  skills,
  summary,
  clock,
  inputMaxChars,
  warn,
  versionTtlMs,
}: ContextDeps): MemoryContextParts {
  const versions = new ActiveVersionCache(memories, {
    clock,
    ...(versionTtlMs === undefined ? {} : { ttlMs: versionTtlMs }),
  });
  const reader = new MemoryRecall({
    repo: memories,
    embedder,
    versions,
    ranking: recall.ranking,
    tracer,
    clock,
  });
  const skillMatcher =
    skills &&
    new SkillMatcher({
      skills: skills.repository,
      files: skills.files,
      embedder,
      versions,
      tokens: skills.config.tokens,
      threshold: skills.config.threshold,
    });
  const context = new ContextBuilder({
    soul,
    window,
    memory: { reader, tokens: recall.memoryTokens, minRelevance: recall.minRelevance },
    tone,
    skillMatcher,
    summaries: summary?.summaries,
    // Every block of the next Turn at its cap: the summary trigger sizes its window by what is left.
    nextTurnCaps: {
      userMessageTokens: charsToTokens(inputMaxChars),
      // The tone source is the Affect tracker: its hints are at most this long.
      toneTokens: tone ? MAX_TONE_HINT_TOKENS : 0,
      skillTokens: skills?.config.tokens ?? 0,
    },
    warn,
  });
  const summaryTrigger =
    summary &&
    new SessionSummaryTrigger({
      summaries: summary.summaries,
      summaryTokens: summary.tokens,
      clock,
    });
  return { context, reader, versions, ...(summaryTrigger ? { summaryTrigger } : {}) };
}
