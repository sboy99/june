import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { CONTEXT_COMPONENTS, estimateToolSpecsTokens, fakeClock } from "@june/core";
import type { Memory } from "@june/core";
import { FakeEmbedder, FakeModelGateway } from "@june/gateway";
import { estimateMessagesTokens } from "@june/loop";
import { InMemoryMetrics, MetricsFlusher } from "@june/obs";
import { JuneDb, SqliteMemoryRepository } from "@june/store";

import { createEvalApp, EVAL_EMBEDDING_VERSION } from "../support/eval-app.ts";

const USER_ID = "u1";
const REPLY = [
  { type: "delta", text: "ok" },
  { type: "usage", model: "fake", usage: { inputTokens: 1, outputTokens: 1 } },
] as const;

let db: JuneDb;
const dirs: string[] = [];
beforeEach(() => {
  db = JuneDb.open(":memory:");
});
afterEach(() => {
  db.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const memory: Memory = {
  id: "m1",
  userId: USER_ID,
  kind: "semantic",
  content: "the user drinks green tea every morning",
  importance: 0.5,
  confidence: 0.9,
  provenance: { source: "extraction", turnId: "turn0", traceId: "trace0" },
  supersededBy: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  expiresAt: null,
  lastRecalledAt: null,
};

async function seedMemory(): Promise<void> {
  const repo = new SqliteMemoryRepository(db);
  const [embedding] = await new FakeEmbedder().embed([memory.content], EVAL_EMBEDDING_VERSION);
  await repo.insertWithVectors(memory, [
    { version: EVAL_EMBEDDING_VERSION, embedding: embedding! },
  ]);
  await repo.setActiveVersion(EVAL_EMBEDDING_VERSION);
}

/** Two Turns in one Session, so the second carries history. */
async function chat(metrics: InMemoryMetrics, affect: "on" | "off" = "on") {
  const gateway = FakeModelGateway.steps([REPLY, REPLY]);
  const evalApp = await createEvalApp({ db, userId: USER_ID, gateway, metrics, affect });
  const created = await evalApp.app.request("/sessions", { method: "POST" });
  const { sessionId } = (await created.json()) as { sessionId: string };
  for (const content of ["hello there", "what tea do I like?"]) {
    const res = await evalApp.app.request(`/sessions/${sessionId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content }),
    });
    await res.text();
  }
  const builds = evalApp.exporter.spans.filter((s) => s.name === "context.build");
  return { gateway, builds };
}

/** Hard Eval (spec exit criterion 1): every Turn's context.build span reports each component, and they add up to what was sent. */
test("each Turn's context.build span carries every component, and their sum is the estimate of the messages and tools sent", async () => {
  // Arrange
  await seedMemory();

  // Act
  const { gateway, builds } = await chat(new InMemoryMetrics());

  // Assert
  expect(builds).toHaveLength(2);
  builds.forEach((span, i) => {
    const request = gateway.calls[i]!.request;
    const sent =
      estimateMessagesTokens(request.messages) + estimateToolSpecsTokens(request.tools ?? []);
    const components = CONTEXT_COMPONENTS.map((c) => span.attributes[`context.tokens.${c}`]);
    expect(components.every((v) => typeof v === "number")).toBe(true);
    expect((components as number[]).reduce((a, b) => a + b, 0)).toBe(sent);
    expect(span.attributes["context.tokens.total"]).toBe(sent);
    expect(span.attributes["context.tokens.tools"]).toBeGreaterThan(0);
    expect(span.attributes["context.tokens.memories"]).toBeGreaterThan(0);
  });
  expect(builds[0]!.attributes["context.tokens.history"]).toBe(0);
  expect(builds[1]!.attributes["context.tokens.history"]).toBeGreaterThan(0);
});

test("an absent Skill, Memories block and tone hint each report 0, not a missing attribute", async () => {
  const { builds } = await chat(new InMemoryMetrics(), "off");

  for (const span of builds) {
    expect(span.attributes).toMatchObject({
      "context.tokens.skill": 0,
      "context.tokens.memories": 0,
      "context.tokens.tone": 0,
      "context.tokens.session_summary": 0,
    });
  }
});

test("the context.tokens histogram is written per component and appears in the metrics file", async () => {
  // Arrange
  const dir = mkdtempSync(join(tmpdir(), "june-context-budget-"));
  dirs.push(dir);
  const path = join(dir, "metrics.jsonl");
  const metrics = new InMemoryMetrics();

  // Act
  await chat(metrics);
  new MetricsFlusher(metrics, path, fakeClock("2026-01-01T00:00:00.000Z")).flush();

  // Assert
  const lines = readFileSync(path, "utf8")
    .trim()
    .split("\n")
    .map(
      (l) =>
        JSON.parse(l) as {
          name: string;
          type: string;
          labels: Record<string, string>;
          count?: number;
        },
    );
  for (const component of CONTEXT_COMPONENTS) {
    const line = lines.find((l) => l.name === "context.tokens" && l.labels.component === component);
    expect(line).toMatchObject({ type: "histogram", count: 2 });
  }
});
