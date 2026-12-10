import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";

import { fakeClock, fakeIds, SESSION_SUMMARIZE_JOB, sessionSummarizeJobId } from "@june/core";
import type { Message } from "@june/core";
import { FakeModelGateway } from "@june/gateway";
import { InMemorySpanExporter } from "@june/obs";
import { PromptRegistry } from "@june/prompts";
import {
  JuneDb,
  SqliteMessageRepository,
  SqliteSessionRepository,
  SqliteSessionSummaryRepository,
  SqliteUserRepository,
} from "@june/store";

import { createWorker } from "./create-worker.ts";

const USER = "local";
const AT = "2026-01-01T00:00:00.000Z";
const SECRET = "sk-test-CANARY-summary-9f3a1c7e5b2d4086";
const EMAIL = "quillon.owner@example.com";
const USAGE = {
  type: "usage",
  model: "small-fake",
  usage: { inputTokens: 1, outputTokens: 1 },
} as const;
const PROMPTS = join(import.meta.dir, "../../prompts");

const dbs: JuneDb[] = [];
afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
});

async function setup(summaryText: string) {
  const db = JuneDb.open(":memory:");
  dbs.push(db);
  await new SqliteUserRepository(db).upsert(USER, AT);
  await new SqliteSessionRepository(db).insert({
    id: "s1",
    userId: USER,
    channel: "api",
    createdAt: AT,
  });
  const messages = new SqliteMessageRepository(db);
  for (let n = 1; n <= 3; n++) {
    const base = {
      sessionId: "s1",
      userId: USER,
      kind: "chat",
      redactions: [],
      partial: false,
      traceId: `t${n}`,
      createdAt: AT,
    } as const;
    await messages.insert({
      ...base,
      id: `u${n}`,
      role: "user",
      content: `question ${n} ${"x".repeat(32)}`,
    } satisfies Message);
    await messages.insert({
      ...base,
      id: `a${n}`,
      role: "assistant",
      content: `answer ${n} ${"y".repeat(32)}`,
    } satisfies Message);
  }
  const gateway = FakeModelGateway.steps([[{ type: "delta", text: summaryText }, USAGE]]);
  const exporter = new InMemorySpanExporter();
  const worker = createWorker({
    ids: fakeIds(),
    db,
    exporter,
    jobLeaseMs: 30_000,
    lockLeaseMs: 30_000,
    clock: fakeClock(AT),
    onError: () => {},
    sessionSummary: { gateway, prompts: new PromptRegistry(PROMPTS), summaryTokens: 100 },
  });
  await worker.queue.enqueue(SESSION_SUMMARIZE_JOB, {
    id: sessionSummarizeJobId("s1", "u3"),
    payload: {
      principal: "user",
      userId: USER,
      sessionId: "s1",
      turnId: "u3",
      throughTurnId: "u2",
      traceId: "t3",
    },
  });
  return { worker, gateway, exporter, summaries: new SqliteSessionSummaryRepository(db) };
}

test("a session.summarize job stores a summary of the Turns through its Turn, with the registry prompt", async () => {
  const { worker, gateway, summaries } = await setup("The user asked questions 1 and 2.");

  await worker.runner.drain();

  expect(await summaries.find(USER, "s1")).toMatchObject({
    throughTurnId: "u2",
    content: "The user asked questions 1 and 2.",
  });
  const request = gateway.calls[0]!.request;
  expect(gateway.calls[0]!.tier).toBe("small");
  expect(request.promptVersionId).toBe(
    new PromptRegistry(PROMPTS).get("session-summary").versionId,
  );
  expect(request.messages[0]!.content).toContain("under 100 tokens");
});

test("a secret or email the model copies into the summary reaches no row and no span", async () => {
  const { worker, summaries, exporter } = await setup(
    `The user shared ${SECRET} and wrote from ${EMAIL}.`,
  );

  await worker.runner.drain();

  const stored = (await summaries.find(USER, "s1"))!.content;
  expect(stored).not.toContain(SECRET);
  expect(stored).not.toContain(EMAIL);
  expect(stored).toContain("The user shared");
  const spans = JSON.stringify(exporter.spans);
  expect(spans).toContain("job.session.summarize");
  expect(spans).not.toContain(SECRET);
  expect(spans).not.toContain(EMAIL);
});
