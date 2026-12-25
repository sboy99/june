export { MemoryWriter, MEMORY_NOT_FOUND, type MemoryWriterDeps } from "./memory-writer";
export { MemoryAdmin, MemoryNotFound, type MemoryAdminDeps } from "./memory-admin.ts";
export { TtlPolicy, SEMANTIC_MAX_TTL_DAYS } from "./ttl-policy.ts";
export { ACTIVE_VERSION_TTL_MS, ActiveVersionCache } from "./active-version-cache.ts";
export type { ActiveVersionCacheOptions } from "./active-version-cache.ts";
export { MemoryRecall, RECALL_SEARCH_K } from "./memory-recall.ts";
export type { MemoryRecallDeps } from "./memory-recall.ts";
export {
  MemoryIndex,
  NOT_EMBEDDED,
  REINDEX_BATCH_SIZE,
  REINDEX_LOCK,
  Reindexer,
  ReindexBusy,
  ReindexLockLost,
  scheduleReindex,
  uncachedVersions,
} from "./memory-index";
export type {
  ActiveVersionSource,
  DocumentEmbedding,
  MeaningMatches,
  MemoryIndexDeps,
  ReindexLock,
  ReindexResult,
  ReindexerDeps,
  ScheduleOutcome,
  ScheduleReindexDeps,
} from "./memory-index";
export {
  DUPLICATE_SIMILARITY,
  LifecycleBusy,
  LifecycleSweeper,
  lifecycleLockName,
} from "./lifecycle-sweeper.ts";
export type {
  ExpiredEntry,
  LifecycleReport,
  LifecycleSweeperDeps,
  SupersededEntry,
  SweepOptions,
  SweepResult,
} from "./lifecycle-sweeper.ts";
export { rankRecall, RRF_K } from "./recall-ranker.ts";
export type {
  RankedCandidate,
  RecallCandidate,
  RecallRanking,
  RecallWeights,
} from "./recall-ranker.ts";
export {
  MemoryExtractor,
  EXTRACT_CANDIDATES,
  type MemoryExtractorDeps,
} from "./memory-extractor.ts";
export { ExtractionOutputInvalid, MAX_EXTRACT_OPERATIONS } from "./extraction-output.ts";
export { MemoryUserDataSource, type MemoryUserDataSourceDeps } from "./memory-user-data-source.ts";
