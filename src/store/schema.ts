import type { Provenance, SkillReplayReport } from "@june/core";
import {
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

export const jobs = sqliteTable(
  "jobs",
  {
    id: text("id").primaryKey(),
    kind: text("kind").notNull(),
    payload: text("payload").notNull().default("{}"),
    status: text("status", { enum: ["pending", "running", "done", "failed"] })
      .notNull()
      .default("pending"),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(3),
    runAt: integer("run_at").notNull(),
    leaseUntil: integer("lease_until"),
    lastError: text("last_error"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [index("jobs_claim_idx").on(t.status, t.runAt)],
);

export const locks = sqliteTable("locks", {
  name: text("name").primaryKey(),
  owner: text("owner").notNull(),
  leaseUntil: integer("lease_until").notNull(),
});

export const auditLog = sqliteTable(
  "audit_log",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: text("user_id").notNull(),
    sessionId: text("session_id").notNull(),
    traceId: text("trace_id").notNull(),
    principal: text("principal", {
      enum: ["user", "scheduler", "subagent"],
    }).notNull(),
    action: text("action").notNull(),
    payloadHash: text("payload_hash").notNull(),
    occurredAt: text("occurred_at").notNull(),
  },
  (t) => [index("audit_log_session_idx").on(t.userId, t.sessionId)],
);

export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  createdAt: text("created_at").notNull(),
});

export const sessions = sqliteTable("sessions", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  channel: text("channel", { enum: ["api", "cli", "scheduler"] }).notNull(),
  createdAt: text("created_at").notNull(),
});

export const messages = sqliteTable(
  "messages",
  {
    id: text("id").primaryKey(),
    sessionId: text("session_id")
      .notNull()
      .references(() => sessions.id),
    userId: text("user_id").notNull(),
    role: text("role", { enum: ["user", "assistant"] }).notNull(),
    kind: text("kind", { enum: ["chat", "scheduled_result", "warn", "error"] })
      .notNull()
      .default("chat"),
    content: text("content").notNull(),
    redactions: text("redactions", { mode: "json" })
      .$type<{ kind: string; count: number }[]>()
      .notNull(),
    partial: integer("partial", { mode: "boolean" }).notNull().default(false),
    traceId: text("trace_id").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [index("messages_session_created_idx").on(t.sessionId, t.createdAt)],
);

/** One Session summary per Session (decision 4 of the context engineering spec). Content is Gate 3 redacted. */
export const sessionSummaries = sqliteTable("session_summaries", {
  sessionId: text("session_id")
    .primaryKey()
    .references(() => sessions.id),
  userId: text("user_id").notNull(),
  /** The newest Turn (user message id) the summary covers. */
  throughTurnId: text("through_turn_id").notNull(),
  content: text("content").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const toolCalls = sqliteTable(
  "tool_calls",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    sessionId: text("session_id")
      .notNull()
      .references(() => sessions.id),
    messageId: text("message_id").notNull(),
    /** Set when a sub-agent made the call: the parent's `delegate_task` call. */
    parentToolCallId: text("parent_tool_call_id"),
    callId: text("call_id").notNull(),
    tool: text("tool").notNull(),
    /** Redacted and capped. */
    args: text("args", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
    verdict: text("verdict", { enum: ["allow", "ask", "deny"] }).notNull(),
    ok: integer("ok", { mode: "boolean" }),
    /** Redacted and capped. */
    output: text("output"),
    costUsd: real("cost_usd").notNull().default(0),
    traceId: text("trace_id").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [index("tool_calls_session_created_idx").on(t.sessionId, t.createdAt)],
);

export const approvals = sqliteTable(
  "approvals",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    sessionId: text("session_id")
      .notNull()
      .references(() => sessions.id),
    toolCallId: text("tool_call_id")
      .notNull()
      .references(() => toolCalls.id),
    status: text("status", { enum: ["pending", "approved", "denied", "timed_out"] }).notNull(),
    decidedBy: text("decided_by"),
    decidedAt: text("decided_at"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [index("approvals_session_created_idx").on(t.sessionId, t.createdAt)],
);

/** Immutable Memories (Stage 3). Forget deletes the row; there is no `deleted_at`. */
export const memories = sqliteTable(
  "memories",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    kind: text("kind", { enum: ["semantic", "episodic"] }).notNull(),
    content: text("content").notNull(),
    importance: real("importance").notNull(),
    confidence: real("confidence").notNull(),
    provenance: text("provenance", { mode: "json" }).$type<Provenance>().notNull(),
    supersededBy: text("superseded_by"),
    expiresAt: text("expires_at"),
    lastRecalledAt: text("last_recalled_at"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [index("memories_user_kind_created_idx").on(t.userId, t.kind, t.createdAt)],
);

/** Append only; never holds content, only its hash. */
export const memoryOps = sqliteTable(
  "memory_ops",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    memoryId: text("memory_id"),
    op: text("op", { enum: ["add", "supersede", "forget"] }).notNull(),
    verdict: text("verdict", { enum: ["written", "denied", "forgotten"] }).notNull(),
    reason: text("reason"),
    source: text("source", { enum: ["extraction", "user", "reflection", "lifecycle"] }).notNull(),
    contentHash: text("content_hash"),
    traceId: text("trace_id").notNull(),
    opKey: text("op_key"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    index("memory_ops_user_trace_idx").on(t.userId, t.traceId),
    uniqueIndex("memory_ops_user_key_idx").on(t.userId, t.opKey),
  ],
);

/** One row per worker, overwritten each poll; `/readyz` reads the newest `beat_at` (epoch ms). */
export const workerHeartbeat = sqliteTable("worker_heartbeat", {
  workerId: text("worker_id").primaryKey(),
  beatAt: integer("beat_at").notNull(),
});

/** One row per Idempotency key; `turn_id` stays null while the first request's Turn is running. Pruned after 24 h. */
export const idempotencyKeys = sqliteTable(
  "idempotency_keys",
  {
    userId: text("user_id").notNull(),
    key: text("key").notNull(),
    sessionId: text("session_id").notNull(),
    turnId: text("turn_id"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.key] }),
    index("idempotency_keys_created_idx").on(t.createdAt),
  ],
);

/** API tokens, SHA-256 hashes only. A revoked token keeps its row. */
export const apiTokens = sqliteTable(
  "api_tokens",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    tokenHash: text("token_hash").notNull(),
    createdAt: text("created_at").notNull(),
    revokedAt: text("revoked_at"),
  },
  (t) => [uniqueIndex("api_tokens_hash_idx").on(t.tokenHash)],
);

export const kv = sqliteTable("kv", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

/** Recurring instructions (Stage 4). Deleting one hard-deletes the row; its Runs stay. */
export const schedules = sqliteTable(
  "schedules",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    cron: text("cron").notNull(),
    timezone: text("timezone").notNull(),
    prompt: text("prompt").notNull(),
    originSessionId: text("origin_session_id")
      .notNull()
      .references(() => sessions.id),
    status: text("status", { enum: ["active", "paused"] }).notNull(),
    nextRunAt: text("next_run_at").notNull(),
    createdAt: text("created_at").notNull(),
    /** Null on rows written before the column; read as `scheduleName(prompt)`. */
    name: text("name"),
  },
  (t) => [
    index("schedules_user_idx").on(t.userId, t.createdAt),
    index("schedules_due_idx").on(t.status, t.nextRunAt),
  ],
);

/** One firing of a Schedule. `schedule_id` has no foreign key: Runs outlive their Schedule. */
export const runs = sqliteTable(
  "runs",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    scheduleId: text("schedule_id").notNull(),
    sessionId: text("session_id")
      .notNull()
      .references(() => sessions.id),
    fireTime: text("fire_time").notNull(),
    status: text("status", { enum: ["running", "succeeded", "failed", "denied"] }).notNull(),
    error: text("error"),
    startedAt: text("started_at").notNull(),
    finishedAt: text("finished_at"),
  },
  (t) => [
    index("runs_user_started_idx").on(t.userId, t.startedAt),
    index("runs_schedule_idx").on(t.scheduleId),
  ],
);

/** Feedback on one Turn (Stage 5). Removed with the user's Memories on a full forget. */
export const feedback = sqliteTable(
  "feedback",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    turnId: text("turn_id").notNull(),
    kind: text("kind", {
      enum: ["thumbs_up", "thumbs_down", "correction", "re_ask", "abandon"],
    }).notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    index("feedback_user_turn_idx").on(t.userId, t.turnId),
    index("feedback_user_created_idx").on(t.userId, t.createdAt),
  ],
);

/** One row per user: relationship state that changes tone only. */
export const affect = sqliteTable("affect", {
  userId: text("user_id").primaryKey(),
  rapport: real("rapport").notNull(),
  trust: real("trust").notNull(),
  mood: real("mood").notNull(),
  moodAt: text("mood_at").notNull(),
  causeTurnIds: text("cause_turn_ids", { mode: "json" }).$type<string[]>().notNull(),
  updatedAt: text("updated_at").notNull(),
  /** The Reflection cycle that last moved rapport; makes a retry's move a no-op. */
  rapportCycleKey: text("rapport_cycle_key"),
});

/** One Reflection over one Window. The diff holds Memory ids, never content. */
export const reflectionRuns = sqliteTable(
  "reflection_runs",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    key: text("key").notNull(),
    status: text("status", { enum: ["running", "done", "failed"] }).notNull(),
    diff: text("diff", { mode: "json" }).$type<{
      added: string[];
      superseded: string[];
      forgotten: string[];
    }>(),
    error: text("error"),
    startedAt: text("started_at").notNull(),
    finishedAt: text("finished_at"),
  },
  (t) => [
    uniqueIndex("reflection_runs_user_key_idx").on(t.userId, t.key),
    index("reflection_runs_user_started_idx").on(t.userId, t.startedAt),
  ],
);

/** The index of a user's Skills (Stage 6). The bodies live in git, never here. */
export const skills = sqliteTable(
  "skills",
  {
    userId: text("user_id").notNull(),
    name: text("name").notNull(),
    status: text("status", { enum: ["draft", "staged", "active", "deprecated"] }).notNull(),
    activeVersion: integer("active_version"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.name] })],
);

/** One saved state of a Skill: its commit, Tool ceiling and eval score. */
export const skillVersions = sqliteTable(
  "skill_versions",
  {
    userId: text("user_id").notNull(),
    skillName: text("skill_name").notNull(),
    version: integer("version").notNull(),
    gitSha: text("git_sha").notNull(),
    toolCeiling: text("tool_ceiling", { mode: "json" }).$type<string[]>().notNull(),
    evalScore: real("eval_score"),
    replay: text("replay", { mode: "json" }).$type<SkillReplayReport>(),
    promotedAt: text("promoted_at"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.skillName, t.version] })],
);

/** Which Skill guided which Turn (Stage 6). Later tickets measure outcomes against these rows. */
export const skillInjections = sqliteTable(
  "skill_injections",
  {
    userId: text("user_id").notNull(),
    turnId: text("turn_id").notNull(),
    traceId: text("trace_id").notNull(),
    skillName: text("skill_name").notNull(),
    version: integer("version").notNull(),
    similarity: real("similarity").notNull(),
    injectedAt: text("injected_at").notNull(),
  },
  (t) => [
    index("skill_injections_turn_idx").on(t.userId, t.turnId),
    index("skill_injections_skill_idx").on(t.userId, t.skillName, t.injectedAt),
  ],
);

/**
 * The change log behind `GET /events` (ADR-0015). Only triggers write it (the `live_events`
 * migration), so a later migration that rebuilds a watched table must create its triggers again.
 */
export const liveEvents = sqliteTable(
  "live_events",
  {
    seq: integer("seq").primaryKey({ autoIncrement: true }),
    userId: text("user_id").notNull(),
    type: text("type").notNull(),
    payload: text("payload", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("live_events_user_seq_idx").on(t.userId, t.seq)],
);

/**
 * Ended spans, the source of the trace read model (ADR-0017). No `user_id`: a span ends before its
 * owner is known, so a trace is the user's whose message carries its `trace_id`. Attributes hold no
 * message text, tool args or output.
 */
export const traceSpans = sqliteTable(
  "trace_spans",
  {
    spanId: text("span_id").primaryKey(),
    traceId: text("trace_id").notNull(),
    parentSpanId: text("parent_span_id"),
    name: text("name").notNull(),
    startMs: integer("start_ms").notNull(),
    endMs: integer("end_ms").notNull(),
    attributes: text("attributes", { mode: "json" })
      .$type<Record<string, string | number | boolean>>()
      .notNull(),
    /** The error's text; null when the span succeeded. */
    error: text("error"),
  },
  (t) => [index("trace_spans_trace_idx").on(t.traceId), index("trace_spans_end_idx").on(t.endMs)],
);
