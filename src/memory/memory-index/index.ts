export { MemoryIndex, NOT_EMBEDDED, REINDEX_BATCH_SIZE, uncachedVersions } from "./memory-index.ts";
export type {
  ActiveVersionSource,
  DocumentEmbedding,
  MeaningMatches,
  MemoryIndexDeps,
} from "./memory-index.ts";
export { REINDEX_LOCK, Reindexer, ReindexBusy, ReindexLockLost } from "./reindexer.ts";
export type { ReindexLock, ReindexResult, ReindexerDeps } from "./reindexer.ts";
export { scheduleReindex } from "./schedule-reindex.ts";
export type { ScheduleOutcome, ScheduleReindexDeps } from "./schedule-reindex.ts";
