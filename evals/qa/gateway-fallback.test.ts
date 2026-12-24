import { expect, test } from "bun:test";

import { createHonoApp } from "@app/api/hono.ts";
import { noAffect } from "@app/api/shared/empty-affect.ts";
import { noFeedback } from "@app/api/shared/empty-feedback.ts";
import {
  emptyMemoryAdmin,
  noLearning,
  noMemoryWrites,
} from "@app/api/shared/empty-memory-admin.ts";
import { emptySkills } from "@app/api/shared/empty-skills.ts";
import { passThroughGates } from "@app/api/shared/pass-through-gates.ts";
import { contextTools, createTestLoop } from "@app/api/shared/test-loop.ts";
import { ContextBuilder, SoulProvider } from "@june/context";
import { fakeClock, fakeIds } from "@june/core";
import {
  FakeModelGateway,
  ModelGateway,
  ModelProviderError,
  type ModelStreamProvider,
} from "@june/gateway";
import { ArgsRedactionCheck } from "@june/guard";
import { InMemorySpanExporter, Tracer } from "@june/obs";
import { SessionManager } from "@june/session";
import {
  auditLog,
  InMemoryRunRepository,
  InMemoryScheduleRepository,
  JuneDb,
  SqliteAuditLog,
  SqliteMessageRepository,
  SqliteSessionReader,
  SqliteSessionRepository,
  SqliteTraceStore,
  SqliteUserRepository,
} from "@june/store";

const USER_ID = "qa";
const USAGE = { inputTokens: 1, outputTokens: 1 };

test("primary failing before the first chunk: the Turn succeeds on the Fallback with no error event and one model.fallback audit row", async () => {
  // Arrange: the primary model is down; the fallback answers.
  const perModel: Record<string, FakeModelGateway> = {
    primary: new FakeModelGateway([
      { fail: new ModelProviderError("Model provider is unavailable", 503) },
    ]),
    backup: new FakeModelGateway([
      { type: "delta", text: "Hello from the fallback." },
      { type: "usage", usage: USAGE, model: "backup" },
    ]),
  };
  const provider: ModelStreamProvider = {
    stream: (request, model) => perModel[model]!.stream(request, "main"),
  };
  const db = JuneDb.open(":memory:");
  try {
    const tracer = new Tracer(new InMemorySpanExporter(), fakeClock());
    const audit = new SqliteAuditLog(db);
    await new SqliteUserRepository(db).upsert(USER_ID, new Date().toISOString());
    const sessions = new SessionManager(
      new SqliteSessionRepository(db),
      new SqliteMessageRepository(db),
      fakeIds(),
      fakeClock(),
    );
    const soul = await SoulProvider.load("soul", async () => "soul");
    const gateway = new ModelGateway(
      provider,
      { main: "primary", small: "primary" },
      tracer,
      fakeClock(),
      {
        fallbackModel: "backup",
        timeoutMs: 1000,
        audit,
      },
    );
    const testLoop = createTestLoop({ gateway, audit, tracer });
    const app = createHonoApp({
      traces: new SqliteTraceStore(db),
      history: new SqliteSessionReader(db),
      admin: emptyMemoryAdmin,
      ...noMemoryWrites,
      feedback: noFeedback,
      affect: noAffect,
      learning: noLearning,
      ...emptySkills,
      schedules: new InMemoryScheduleRepository(),
      scheduleTextCheck: new ArgsRedactionCheck(),
      runs: new InMemoryRunRepository(),
      audit,
      tracer,
      sessions,
      userId: USER_ID,
      ...testLoop,
      context: new ContextBuilder({
        soul,
        window: { windowTokens: 1000, reserveTokens: 0 },
        ...contextTools(testLoop.loop),
      }),
      gates: passThroughGates,
    });

    // Act
    const created = await app.request("/sessions", { method: "POST" });
    const { sessionId } = (await created.json()) as { sessionId: string };
    const res = await app.request(`/sessions/${sessionId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "hi" }),
    });
    const sse = await res.text();

    // Assert
    expect(sse).toContain("Hello from the fallback.");
    expect(sse).toMatch(/^event: done$/m);
    expect(sse).not.toMatch(/^event: error$/m);
    const fallbackRows = db.orm
      .select()
      .from(auditLog)
      .all()
      .filter((row) => row.action === "model.fallback");
    expect(fallbackRows).toHaveLength(1);
  } finally {
    db.close();
  }
});
