import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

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
  channel: text("channel", { enum: ["api", "cli"] }).notNull(),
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
    content: text("content").notNull(),
    redactions: text("redactions", { mode: "json" }).$type<{ kind: string; count: number }[]>().notNull(),
    partial: integer("partial", { mode: "boolean" }).notNull().default(false),
    traceId: text("trace_id").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [index("messages_session_created_idx").on(t.sessionId, t.createdAt)],
);
