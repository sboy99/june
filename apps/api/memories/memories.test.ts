import { afterEach, beforeEach, expect, test } from "bun:test";

import { DAY_MS } from "@june/core";
import type { Memory } from "@june/core";
import { FakeEmbedder, FakeModelGateway } from "@june/gateway";
import { JuneDb } from "@june/store";

import { createEvalApp, EVAL_EMBEDDING_VERSION } from "../../../evals/support/eval-app.ts";

const USER_ID = "viewer";
const NOW = Date.now();
const REPLY = [
  { type: "delta", text: "ok" },
  { type: "usage", model: "fake", usage: { inputTokens: 1, outputTokens: 1 } },
] as const;

let db: JuneDb;
beforeEach(() => {
  db = JuneDb.open(":memory:");
});
afterEach(() => db.close());

type App = Awaited<ReturnType<typeof createEvalApp>>["app"];
interface ListedMemory {
  readonly id: string;
  readonly kind: string;
  readonly content: string;
  readonly importance: number;
}

const memory = (id: string, content: string, overrides: Partial<Memory> = {}): Memory => ({
  id,
  userId: USER_ID,
  kind: "semantic",
  content,
  importance: 0.5,
  confidence: 0.9,
  provenance: { source: "extraction", turnId: "turn0", traceId: "trace0" },
  supersededBy: null,
  createdAt: new Date(NOW - DAY_MS).toISOString(),
  expiresAt: null,
  lastRecalledAt: null,
  ...overrides,
});

async function setup(memories: readonly Memory[]) {
  const gateway = FakeModelGateway.steps([REPLY, REPLY]);
  const evalApp = await createEvalApp({ db, userId: USER_ID, gateway });
  const embedder = new FakeEmbedder();
  for (const m of memories) {
    const [embedding] = await embedder.embed([m.content], EVAL_EMBEDDING_VERSION);
    await evalApp.memories.insertWithVectors(m, [
      { version: EVAL_EMBEDDING_VERSION, embedding: embedding! },
    ]);
  }
  await evalApp.memories.setActiveVersion(EVAL_EMBEDDING_VERSION);
  return { ...evalApp, gateway };
}

test("GET /memories lists live Memories only, with the viewer fields", async () => {
  const { app } = await setup([
    memory("m1", "likes green tea", { importance: 0.8 }),
    memory("m2", "old address", { supersededBy: "m1" }),
    memory("m3", "ate soup", { kind: "episodic", expiresAt: new Date(NOW - 1000).toISOString() }),
    memory("m4", "someone else", { userId: "other" }),
  ]);

  const res = await app.request("/memories");

  expect(res.status).toBe(200);
  expect(await res.json()).toEqual([
    {
      id: "m1",
      kind: "semantic",
      content: "likes green tea",
      importance: 0.8,
      createdAt: expect.any(String),
      expiresAt: null,
    },
  ]);
});

test("GET /memories?kind= filters by kind and rejects an unknown kind", async () => {
  const { app } = await setup([
    memory("m1", "a fact"),
    memory("m2", "an event", { kind: "episodic" }),
  ]);

  const episodic = (await (await app.request("/memories?kind=episodic")).json()) as Array<{
    id: string;
  }>;
  const bad = await app.request("/memories?kind=nonsense");

  expect(episodic.map((m) => m.id)).toEqual(["m2"]);
  expect(bad.status).toBe(400);
});

test("DELETE /memories/:id returns 204 and the Memory is gone from the list", async () => {
  const { app } = await setup([memory("m1", "likes green tea")]);

  const res = await app.request("/memories/m1", { method: "DELETE" });

  expect(res.status).toBe(204);
  expect(await (await app.request("/memories")).json()).toEqual([]);
});

test("DELETE /memories/:id returns 404 for an unknown id and for another user's id", async () => {
  const { app, memories } = await setup([memory("m1", "theirs", { userId: "other" })]);

  const unknown = await app.request("/memories/nope", { method: "DELETE" });
  const foreign = await app.request("/memories/m1", { method: "DELETE" });

  expect(unknown.status).toBe(404);
  expect(foreign.status).toBe(404);
  expect(await memories.findById("other", "m1")).not.toBeNull();
});

test("a forgotten Memory is absent from the next Turn's context", async () => {
  const { app, gateway } = await setup([memory("m1", "likes green tea")]);
  const turn = async (): Promise<string> => {
    const created = await app.request("/sessions", { method: "POST" });
    const { sessionId } = (await created.json()) as { sessionId: string };
    const res = await app.request(`/sessions/${sessionId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "likes green tea" }),
    });
    await res.text();
    return JSON.stringify(gateway.calls.at(-1)?.request.messages ?? []);
  };

  const before = await turn();
  await app.request("/memories/m1", { method: "DELETE" });
  const after = await turn();

  // The user's own message repeats the text once; the Memory block is the second occurrence.
  expect(before.match(/likes green tea/g)?.length).toBe(2);
  expect(after.match(/likes green tea/g)?.length).toBe(1);
});

test("DELETE /memories forgets every Memory, live or expired, with the user's Feedback and Affect, and no one else's", async () => {
  const { app, memories, feedback, affectRepository } = await setup([
    memory("m1", "likes green tea"),
    memory("m2", "ate soup", { kind: "episodic", expiresAt: new Date(NOW - 1000).toISOString() }),
    memory("m3", "theirs", { userId: "other" }),
  ]);
  const at = new Date(NOW).toISOString();
  for (const userId of [USER_ID, "other"]) {
    await feedback.insert({
      id: `f-${userId}`,
      userId,
      turnId: "t",
      kind: "thumbs_up",
      createdAt: at,
    });
    await affectRepository.save({
      userId,
      rapport: 0.5,
      trust: 0.5,
      mood: 0,
      moodAt: at,
      causeTurnIds: ["t"],
      updatedAt: at,
    });
  }

  const res = await app.request("/memories", { method: "DELETE" });

  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({
    memoriesRemoved: 2,
    feedbackRemoved: 1,
    affectRemoved: true,
    skillsForgetQueued: true,
  });
  expect(await memories.findById(USER_ID, "m1")).toBeNull();
  expect(await memories.findById(USER_ID, "m2")).toBeNull();
  expect(await memories.findById("other", "m3")).not.toBeNull();
  expect(await feedback.listSince(USER_ID, "1970-01-01T00:00:00.000Z")).toEqual([]);
  expect(await affectRepository.get(USER_ID)).toBeNull();
  expect(await feedback.listSince("other", "1970-01-01T00:00:00.000Z")).toHaveLength(1);
  expect(await affectRepository.get("other")).not.toBeNull();
});

const send = (app: App, method: "POST" | "PUT", path: string, body: unknown) =>
  app.request(path, {
    method,
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

const listed = async (app: App) =>
  (await (await app.request("/memories")).json()) as ListedMemory[];

test("POST /memories stores a Memory from the user and returns it", async () => {
  const { app, memories } = await setup([]);

  const res = await send(app, "POST", "/memories", { kind: "semantic", content: "tea: green" });

  expect(res.status).toBe(201);
  const created = (await res.json()) as ListedMemory;
  expect(created).toMatchObject({ kind: "semantic", content: "tea: green", importance: 0.6 });
  expect(await listed(app)).toEqual([created]);
  expect((await memories.findById(USER_ID, created.id))?.provenance.source).toBe("user");
});

test("PUT /memories/:id supersedes the Memory: a new id, the old one gone, importance kept", async () => {
  const { app, memories } = await setup([memory("m1", "tea: green", { importance: 0.9 })]);

  const res = await send(app, "PUT", "/memories/m1", { kind: "semantic", content: "tea: black" });

  expect(res.status).toBe(200);
  const updated = (await res.json()) as ListedMemory;
  expect(updated.id).not.toBe("m1");
  expect(updated).toMatchObject({ content: "tea: black", importance: 0.9 });
  expect(await listed(app)).toEqual([updated]);
  expect((await memories.findById(USER_ID, "m1"))?.supersededBy).toBe(updated.id);
});

test("PUT /memories/:id takes a new kind and importance", async () => {
  const { app } = await setup([memory("m1", "tea: green")]);

  const res = await send(app, "PUT", "/memories/m1", {
    kind: "episodic",
    content: "drank tea",
    importance: 0.2,
  });

  expect(await res.json()).toMatchObject({ kind: "episodic", importance: 0.2 });
});

test("PUT /memories/:id returns 404 for an unknown, foreign, superseded or expired Memory", async () => {
  const { app } = await setup([
    memory("m1", "theirs", { userId: "other" }),
    memory("m2", "old", { supersededBy: "m1" }),
    memory("m3", "gone", { expiresAt: new Date(NOW - 1000).toISOString() }),
  ]);

  for (const id of ["nope", "m1", "m2", "m3"]) {
    const res = await send(app, "PUT", `/memories/${id}`, { kind: "semantic", content: "new" });
    expect(res.status).toBe(404);
  }
  expect(await listed(app)).toEqual([]);
});

test.each([
  ["a key", `api key sk-${"a1".repeat(12)}`, "a key or token"],
  ["a card number", "card 4111 1111 1111 1111", "a card number"],
  ["an email", "mail: mara@example.com", "an email address"],
])("a write holding %s is refused with 422 and stores nothing", async (_, content, named) => {
  const { app, memories } = await setup([memory("m1", "tea: green")]);
  const body = { kind: "semantic", content };

  const created = await send(app, "POST", "/memories", body);
  const updated = await send(app, "PUT", "/memories/m1", body);

  for (const res of [created, updated]) {
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: string }).error).toContain(named);
  }
  expect((await listed(app)).map((m) => m.content)).toEqual(["tea: green"]);
  expect((await memories.findById(USER_ID, "m1"))?.supersededBy).toBeNull();
});

test("a write over the Memory size cap is refused with 422", async () => {
  const { app } = await setup([]);

  const res = await send(app, "POST", "/memories", {
    kind: "semantic",
    content: "long ".repeat(200),
  });

  expect(res.status).toBe(422);
  expect(await listed(app)).toEqual([]);
});

test("a malformed write body is a 400", async () => {
  const { app } = await setup([memory("m1", "tea: green")]);

  for (const body of ["not json", { kind: "semantic", content: "  " }, { content: "x" }]) {
    expect((await send(app, "POST", "/memories", body)).status).toBe(400);
    expect((await send(app, "PUT", "/memories/m1", body)).status).toBe(400);
  }
});
