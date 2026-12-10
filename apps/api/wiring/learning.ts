import { AffectTracker } from "@june/affect";
import { type Config, loadAffectConfig, loadMemoryWriteConfig } from "@june/config";
import type { EmbeddingVersion, IEmbedder } from "@june/core";
import { QueryEmbeddingCache } from "@june/gateway";
import {
  SqliteAffectRepository,
  SqliteFeedbackRepository,
  SqliteMemoryRepository,
  SqliteSkillRepository,
} from "@june/store";

import { createVersionCache } from "../shared/context.ts";
import { createMemoryWrite } from "../shared/memory.ts";
import { GitSkillReader } from "../shared/skill-reader.ts";
import type { Platform } from "./platform.ts";

export interface LearningDeps {
  readonly config: Config;
  readonly platform: Platform;
  readonly embedder: IEmbedder;
  readonly embedVersion: EmbeddingVersion;
}

/** What the agent learns and remembers: Memories, Skills, Affect and Feedback, with the embedding plumbing for Recall. */
export function createLearning({ config, platform, embedder, embedVersion }: LearningDeps) {
  const { db, clock, ids, audit, events } = platform;
  const memoryRepository = new SqliteMemoryRepository(db);
  const skillRepository = new SqliteSkillRepository(db);
  const skillReader = new GitSkillReader(config.skillsDir);
  // Affect changes tone only: the Context builder reads it for one hint; Gate 2 and the Policy never do.
  const affectRepository = new SqliteAffectRepository(db);
  const feedbackRepository = new SqliteFeedbackRepository(db);
  const affect = new AffectTracker({ affect: affectRepository, config: loadAffectConfig(), clock });
  // The context recalls once per Turn with the active Embedding version (read from kv, cached briefly).
  // Recall, Skill matching and toolset selection embed each Turn's message once and share it from here.
  const queryEmbedder = new QueryEmbeddingCache(embedder);
  const versions = createVersionCache(memoryRepository, clock);
  // Forget goes through the same Gate 3 and writer the worker uses, so the viewer is audited like any write.
  const { admin } = createMemoryWrite({
    repo: memoryRepository,
    embedder,
    wantedVersion: embedVersion,
    audit,
    events,
    config: loadMemoryWriteConfig(),
    clock,
    ids,
  });
  return {
    memoryRepository,
    skillRepository,
    skillReader,
    affectRepository,
    feedbackRepository,
    affect,
    queryEmbedder,
    versions,
    admin,
  };
}

export type Learning = ReturnType<typeof createLearning>;
