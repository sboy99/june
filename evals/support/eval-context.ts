import { createContext } from "@app/api/shared/context.ts";
import { TEST_WINDOW } from "@app/api/shared/test-loop.ts";
import type { AffectTracker } from "@june/affect";
import { loadRecallConfig, loadSkillUseConfig } from "@june/config";
import type { SoulProvider } from "@june/context";
import type { IClock, IEmbedder, IMemoryRepository, ISkillStore } from "@june/core";
import type { ActiveVersionCache } from "@june/memory";
import type { Tracer } from "@june/obs";
import {
  type JuneDb,
  SqliteSessionSummaryRepository,
  type SqliteSkillRepository,
} from "@june/store";

import { type EvalAppOptions, INPUT_MAX_CHARS } from "./eval-app-types.ts";

export interface EvalContextDeps {
  readonly db: JuneDb;
  readonly options: EvalAppOptions;
  readonly skillRepository: SqliteSkillRepository;
  readonly skillFiles: Pick<ISkillStore, "read">;
  readonly affect: AffectTracker;
  readonly soul: SoulProvider;
  readonly memories: IMemoryRepository;
  readonly versions: ActiveVersionCache;
  readonly queryEmbedder: IEmbedder;
  readonly tracer: Tracer;
  readonly clock: IClock;
  readonly tools: Parameters<typeof createContext>[0]["tools"];
}

/** The Context the eval app's Turns assemble: Soul, Recall, Skills, tone and the optional summary. */
export function buildEvalContext(deps: EvalContextDeps) {
  const { db, options, skillRepository, skillFiles, affect, soul, memories } = deps;
  const { window = TEST_WINDOW, memory = {}, summaryTokens } = options;
  const { affect: affectMode = "on", inputMaxChars = INPUT_MAX_CHARS } = options;
  return createContext({
    skills: { repository: skillRepository, files: skillFiles, config: loadSkillUseConfig({}) },
    ...(affectMode === "on" ? { tone: affect } : {}),
    soul,
    window,
    ...(summaryTokens === undefined
      ? {}
      : { summary: { summaries: new SqliteSessionSummaryRepository(db), tokens: summaryTokens } }),
    recall: memory.recall ?? loadRecallConfig({}),
    memories,
    versions: deps.versions,
    embedder: deps.queryEmbedder,
    tracer: deps.tracer,
    clock: deps.clock,
    inputMaxChars,
    tools: deps.tools,
  });
}
