// S1b exit 6, part 2 (hard Eval): export, then delete, over the real API app and the real sources.
// Afterwards only tombstoned audit rows are left, Recall for the deleted user returns nothing, a
// bystander is untouched, and a failing source rolls the whole delete back.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createUserDataSources } from "@app/api/shared/user-data.ts";
import { loadRecallConfig } from "@june/config";
import type { Envelope, IUserDataSource } from "@june/core";
import { FakeModelGateway } from "@june/gateway";
import { ActiveVersionCache, MemoryIndex, MemoryRecall } from "@june/memory";
import { InMemorySpanExporter, Tracer } from "@june/obs";
import { SystemClock } from "@june/platform";
import {
  JuneDb,
  SqliteAuditLog,
  SqliteAuditTombstoner,
  SqliteUnitOfWork,
  TOMBSTONE_PREFIX,
} from "@june/store";
import { UserDataService } from "@june/userdata";

import { createEvalApp, EVAL_EMBEDDING_VERSION, type EvalApp } from "../support/eval-app.ts";
import { chatTurn, createExtractionWorker, extractorReply } from "../support/extraction.ts";

const LEAVER = "leaver-7f3a91";
const BYSTANDER = "bystander-c20e44";
const FACT = "The user keeps a pet axolotl named Quillon";
const USAGE = { type: "usage", model: "fake", usage: { inputTokens: 1, outputTokens: 1 } } as const;
const REPLY = [{ type: "delta", text: "ok" }, USAGE] as const;
/** The worker's own audit rows (job failures) name no person. */
const SYSTEM_USER = "system";
const AT = "2026-01-01T00:00:00.000Z";

let db: JuneDb;
let skillsDir: string;
let workspaceRoot: string;
beforeEach(() => {
  db = JuneDb.open(":memory:");
  skillsDir = mkdtempSync(join(tmpdir(), "june-privacy-"));
  workspaceRoot = mkdtempSync(join(tmpdir(), "june-privacy-ws-"));
});
afterEach(() => {
  db.close();
  rmSync(skillsDir, { recursive: true, force: true });
  rmSync(workspaceRoot, { recursive: true, force: true });
});

/** Rows the user owns, per table, over every table with a `user_id` column, plus `users` and the jobs naming the user. */
function rowsOf(userId: string): Record<string, number> {
  const tables = db
    .all<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
    )
    .map((row) => row.name)
    .filter((name) => db.columns(name).includes("user_id") && name !== "audit_log");
  const counts: Record<string, number> = Object.fromEntries(
    tables.map((t) => [t, db.rows(t).filter((r) => r.user_id === userId).length]),
  );
  counts.users = db.rows("users").filter((r) => r.id === userId).length;
  counts.jobs_naming_user = db
    .rows("jobs")
    .filter((r) => String(r.payload).includes(userId)).length;
  return counts;
}

const total = (counts: Record<string, number>): number =>
  Object.values(counts).reduce((sum, n) => sum + n, 0);

/** Rows in tables the schema walk cannot see by user: the vector and keyword indexes. */
function indexRows(): { vectors: number; keywords: number } {
  const vecTables = db
    .all<{ name: string }>("SELECT name FROM sqlite_master WHERE name LIKE 'memory_vec_%'")
    .map((r) => r.name)
    .filter((n) => /^memory_vec_\d+$/.test(n));
  return {
    vectors: vecTables.reduce((sum, table) => sum + db.rows(table).length, 0),
    keywords: db.all<{ n: number }>("SELECT count(*) AS n FROM memory_fts")[0]!.n,
  };
}

/** Hand-written rows for the tables a chat Turn does not reach, so every family has data to export and delete. */
function seedTheRest(userId: string, sessionId: string): void {
  const run = (sql: string, ...params: (string | number | null)[]) => db.run(sql, ...params);
  run(
    "INSERT INTO tool_calls(id, user_id, session_id, message_id, call_id, tool, args, verdict, trace_id, created_at) VALUES (?, ?, ?, 'm', 'c', 'bash', '{}', 'allow', 't', ?)",
    `tc-${userId}`,
    userId,
    sessionId,
    AT,
  );
  run(
    "INSERT INTO approvals(id, user_id, session_id, tool_call_id, status, created_at) VALUES (?, ?, ?, ?, 'approved', ?)",
    `ap-${userId}`,
    userId,
    sessionId,
    `tc-${userId}`,
    AT,
  );
  run(
    "INSERT INTO schedules(id, user_id, cron, timezone, prompt, origin_session_id, status, next_run_at, created_at) VALUES (?, ?, '0 9 * * *', 'UTC', 'remind me', ?, 'active', ?, ?)",
    `sch-${userId}`,
    userId,
    sessionId,
    AT,
    AT,
  );
  run(
    "INSERT INTO runs(id, user_id, schedule_id, session_id, fire_time, status, started_at) VALUES (?, ?, ?, ?, ?, 'succeeded', ?)",
    `run-${userId}`,
    userId,
    `sch-${userId}`,
    sessionId,
    AT,
    AT,
  );
  run(
    "INSERT INTO feedback(id, user_id, turn_id, kind, created_at) VALUES (?, ?, 't', 'thumbs_up', ?)",
    `fb-${userId}`,
    userId,
    AT,
  );
  run(
    "INSERT INTO affect(user_id, rapport, trust, mood, mood_at, cause_turn_ids, updated_at) VALUES (?, 0.5, 0.5, 0, ?, '[]', ?)",
    userId,
    AT,
    AT,
  );
  run(
    "INSERT INTO reflection_runs(id, user_id, key, status, started_at) VALUES (?, ?, 'k', 'done', ?)",
    `rr-${userId}`,
    userId,
    AT,
  );
  run(
    "INSERT INTO skills(user_id, name, status, active_version, created_at, updated_at) VALUES (?, 'tidy', 'active', 1, ?, ?)",
    userId,
    AT,
    AT,
  );
  run(
    "INSERT INTO skill_versions(user_id, skill_name, version, git_sha, tool_ceiling, created_at) VALUES (?, 'tidy', 1, 'abc', '[]', ?)",
    userId,
    AT,
  );
  run(
    "INSERT INTO skill_injections(user_id, turn_id, trace_id, skill_name, version, similarity, injected_at) VALUES (?, 't', 't', 'tidy', 1, 0.9, ?)",
    userId,
    AT,
  );
  run(
    "INSERT INTO idempotency_keys(user_id, key, session_id, created_at) VALUES (?, 'k1', ?, 0)",
    userId,
    sessionId,
  );
  run(
    "INSERT INTO api_tokens(id, user_id, token_hash, created_at) VALUES (?, ?, ?, ?)",
    `tok-${userId}`,
    userId,
    `hash-${userId}`,
    AT,
  );
  run(
    "INSERT INTO session_summaries(session_id, user_id, through_turn_id, content, updated_at) VALUES (?, ?, 't', ?, ?)",
    sessionId,
    userId,
    `summary of ${userId}`,
    AT,
  );
  mkdirSync(join(skillsDir, userId, "tidy"), { recursive: true });
  writeFileSync(join(skillsDir, userId, "tidy", "SKILL.md"), `skill of ${userId}`);
  mkdirSync(join(workspaceRoot, userId, sessionId), { recursive: true });
  writeFileSync(join(workspaceRoot, userId, sessionId, "notes.txt"), `notes of ${userId}`);
}

/** A Turn through the API and the extractor job for one user; the fact is remembered with vectors and keywords. */
async function userWithHistory(userId: string): Promise<EvalApp> {
  const evalApp = await createEvalApp({
    db,
    userId,
    gateway: FakeModelGateway.steps([REPLY]),
    userData: { skillsDir, workspaceRoot },
  });
  await evalApp.memories.setActiveVersion(EVAL_EMBEDDING_VERSION);
  const { sessionId } = await chatTurn(evalApp, `My pet axolotl is called Quillon. (${userId})`);
  const extractor = FakeModelGateway.steps([
    extractorReply({
      op: "add",
      kind: "semantic",
      content: `${FACT} (${userId})`,
      importance: 0.8,
    }),
  ]);
  await createExtractionWorker({ db, gateway: extractor }).runner.drain();
  seedTheRest(userId, sessionId);
  return evalApp;
}

async function recallFor(evalApp: EvalApp, userId: string): Promise<readonly string[]> {
  const clock = new SystemClock();
  const reader = new MemoryRecall({
    repo: evalApp.memories,
    index: new MemoryIndex({
      repo: evalApp.memories,
      embedder: evalApp.embedder,
      versions: new ActiveVersionCache(evalApp.memories, { clock, ttlMs: 0 }),
      wantedVersion: null,
    }),
    ranking: loadRecallConfig({}).ranking,
    tracer: new Tracer(new InMemorySpanExporter(), clock),
    clock,
  });
  const envelope: Envelope = {
    userId,
    sessionId: "privacy-eval",
    traceId: "privacy-eval",
    principal: "user",
  };
  return (await reader.recall({ text: "what is my pet axolotl called?", limit: 5 }, envelope)).map(
    (hit) => hit.memory.content,
  );
}

test("export then delete leaves only tombstoned audit rows, and Recall for the deleted user returns nothing", async () => {
  const leaver = await userWithHistory(LEAVER);
  await userWithHistory(BYSTANDER);
  const bystanderBefore = rowsOf(BYSTANDER);
  const indexBefore = indexRows();
  expect(await recallFor(leaver, LEAVER)).toHaveLength(1);

  // Export: one key per source, real content, no embeddings, no token hash.
  const exported = await leaver.app.request("/user/export", { method: "POST" });
  const bundle = (await exported.json()) as {
    userId: string;
    sources: Record<string, Record<string, unknown[]>>;
  };
  const exportText = JSON.stringify(bundle);
  expect(exported.status).toBe(200);
  expect(Object.keys(bundle.sources).sort()).toEqual([
    "conversations",
    "inbound",
    "jobs",
    "learning",
    "memories",
    "schedules",
    "skill_files",
    "skills",
    "tool_calls",
    "traces",
    "workspaces",
  ]);
  expect(bundle.sources.conversations?.messages?.length).toBe(2);
  const exportedSpans = bundle.sources.traces?.trace_spans as { traceId: string }[];
  expect(exportedSpans.length).toBeGreaterThan(0);
  expect(bundle.sources.conversations?.session_summaries).toMatchObject([
    { content: `summary of ${LEAVER}` },
  ]);
  expect(bundle.sources.memories?.memories?.length).toBe(1);
  expect(exportText).toContain("Quillon");
  expect(exportText).not.toMatch(/embedding/i);
  expect(exportText).not.toContain(`hash-${LEAVER}`);
  expect(exportText).not.toContain(BYSTANDER);
  // Not vacuous: every table the user owns rows in holds some.
  expect(Object.entries(rowsOf(LEAVER)).filter(([, n]) => n === 0)).toEqual([]);
  const auditBefore = db.rows("audit_log").length;

  // Delete: confirmation header required.
  const refused = await leaver.app.request("/user", { method: "DELETE" });
  expect(refused.status).toBe(400);
  expect(total(rowsOf(LEAVER))).toBeGreaterThan(0);
  const deleted = await leaver.app.request("/user", {
    method: "DELETE",
    headers: { "X-Confirm-Delete": LEAVER },
  });
  const report = (await deleted.json()) as {
    counts: Record<string, number>;
    auditRowsTombstoned: number;
  };

  expect(deleted.status).toBe(200);
  expect(report.counts.memories).toBeGreaterThanOrEqual(2);
  expect(report.counts.conversations).toBe(5);
  expect(report.counts.inbound).toBe(2);
  expect(report.auditRowsTombstoned).toBeGreaterThan(0);
  // Nothing of the user is left anywhere with a user_id, in the indexes, or on disk.
  expect(total(rowsOf(LEAVER))).toBe(0);
  const gone = new Set(exportedSpans.map((s) => s.traceId));
  const left = db.all<{ trace_id: string }>("SELECT trace_id FROM trace_spans");
  expect(left.filter((s) => gone.has(s.trace_id))).toEqual([]);
  expect(existsSync(join(skillsDir, LEAVER))).toBe(false);
  expect(existsSync(join(workspaceRoot, LEAVER))).toBe(false);
  expect(existsSync(join(workspaceRoot, BYSTANDER))).toBe(true);
  // Only audit rows survive, each tombstoned or the bystander's; the Forget of the one Memory and the delete itself each added a row.
  const audit = db.rows("audit_log");
  expect(audit.filter((r) => r.user_id === LEAVER)).toEqual([]);
  expect(
    audit.filter(
      (r) =>
        ![BYSTANDER, SYSTEM_USER].includes(String(r.user_id)) &&
        !String(r.user_id).startsWith(TOMBSTONE_PREFIX),
    ),
  ).toEqual([]);
  expect(audit.filter((r) => r.action === "user.deleted")).toHaveLength(1);
  expect(audit.length).toBe(auditBefore + 2);
  expect(audit.filter((r) => r.action === "memory.forgotten")).toHaveLength(1);
  expect(JSON.stringify(audit)).not.toContain(LEAVER);
  expect(JSON.stringify(db.rows("memory_ops"))).not.toContain(LEAVER);
  expect(indexBefore).toEqual({ vectors: 2, keywords: 2 });
  expect(indexRows()).toEqual({ vectors: 1, keywords: 1 });
  // Recall finds nothing for the deleted user, the viewer lists nothing, and the bystander is untouched.
  expect(await recallFor(leaver, LEAVER)).toEqual([]);
  expect(await (await leaver.app.request("/memories")).json()).toEqual([]);
  expect(rowsOf(BYSTANDER)).toEqual(bystanderBefore);
  expect(await recallFor(leaver, BYSTANDER)).toHaveLength(1);
});

test("a failing source rolls the whole delete back: every row, index entry, file and audit row is still there", async () => {
  const leaver = await userWithHistory(LEAVER);
  const failing: IUserDataSource = {
    name: "failing",
    tables: [],
    export: async () => ({}),
    delete: async () => Promise.reject(new Error("disk full")),
  };
  const sources = [
    ...createUserDataSources({
      db,
      audit: new SqliteAuditLog(db),
      admin: adminOf(leaver),
      memories: leaver.memories,
      skills: leaver.skillRepository,
      skillFiles: { read: async () => null },
      skillsDir,
      workspaceRoot,
      clock: new SystemClock(),
      ids: {
        next: () => crypto.randomUUID(),
        nextTraceId: () => crypto.randomUUID().replaceAll("-", ""),
      },
    }).filter((s) => s.name !== "skill_files" && s.name !== "workspaces"),
    failing,
  ];
  const service = new UserDataService({
    sources,
    unitOfWork: new SqliteUnitOfWork(db),
    tombstoner: new SqliteAuditTombstoner(db),
    audit: new SqliteAuditLog(db),
    clock: new SystemClock(),
    ids: {
      next: () => crypto.randomUUID(),
      nextTraceId: () => crypto.randomUUID().replaceAll("-", ""),
    },
  });
  const before = {
    rows: rowsOf(LEAVER),
    index: indexRows(),
    audit: db.rows("audit_log"),
    ops: db.rows("memory_ops"),
  };

  await expect(service.delete(LEAVER)).rejects.toThrow("disk full");

  expect(rowsOf(LEAVER)).toEqual(before.rows);
  expect(indexRows()).toEqual(before.index);
  expect(db.rows("audit_log")).toEqual(before.audit);
  expect(db.rows("memory_ops")).toEqual(before.ops);
  expect(await recallFor(leaver, LEAVER)).toHaveLength(1);
  expect(existsSync(join(skillsDir, LEAVER))).toBe(true);
});

/** The viewer's Forget path, as the API wires it, for a hand-built service. */
function adminOf(evalApp: EvalApp) {
  return {
    list: async () => [],
    forget: async () => {},
    forgetAll: async (envelope: Envelope) => {
      const memories = await evalApp.memories.listAll(envelope.userId);
      for (const memory of memories) await evalApp.memories.hardDelete(envelope.userId, memory.id);
      return memories.length;
    },
  };
}
