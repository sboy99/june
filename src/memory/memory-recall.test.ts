import { expect, test } from "bun:test";

import { fakeClock } from "@june/core";
import type {
  EmbeddingVersion,
  Envelope,
  IEmbedder,
  IMemoryRepository,
  ITracer,
  ITraceSpan,
  ITraceSpanOptions,
  Memory,
} from "@june/core";

import { MemoryIndex } from "./memory-index";
import { MemoryRecall, RECALL_SEARCH_K } from "./memory-recall.ts";

const NOW = "2026-06-01T00:00:00.000Z";
const V: EmbeddingVersion = { model: "fake", dim: 2 };
const envelope: Envelope = { userId: "u1", sessionId: "s", traceId: "t", principal: "user" };
const ranking = { weights: { relevance: 1, recency: 0, importance: 0 }, halfLifeDays: 30 };

const memory = (id: string, overrides: Partial<Memory> = {}): Memory => ({
  id,
  userId: "u1",
  kind: "semantic",
  content: `content ${id}`,
  importance: 0.5,
  confidence: 0.9,
  provenance: { source: "extraction", turnId: "turn", traceId: "t0" },
  supersededBy: null,
  createdAt: "2026-05-01T00:00:00.000Z",
  expiresAt: null,
  lastRecalledAt: null,
  ...overrides,
});

interface RecordedSpan {
  name: string;
  options: ITraceSpanOptions;
  attributes: Record<string, string | number | boolean>;
  error: string | undefined;
}

function recordingTracer() {
  const spans: RecordedSpan[] = [];
  const tracer: ITracer = {
    startSpan(name, options = {}) {
      const span: RecordedSpan = {
        name,
        options,
        attributes: { ...options.attributes },
        error: undefined,
      };
      spans.push(span);
      return {
        setAttribute: (key, value) => void (span.attributes[key] = value),
        setError: (message) => void (span.error = message),
        end: () => undefined,
      };
    },
  };
  return { spans, tracer };
}

interface Setup {
  vector?: readonly Memory[];
  keyword?: readonly Memory[];
  active?: EmbeddingVersion | null;
  embedder?: IEmbedder;
  ranking?: typeof ranking;
  recent?: readonly Memory[];
  markRecalled?: IMemoryRepository["markRecalled"];
}

function setup({
  vector = [],
  keyword = [],
  active = V,
  embedder,
  ranking: rank = ranking,
  markRecalled,
  recent = [],
}: Setup = {}) {
  const calls: { method: string; args: unknown[] }[] = [];
  const repo = {
    vectorSearch: async (...args: unknown[]) => (
      calls.push({ method: "vectorSearch", args }),
      vector
    ),
    keywordSearch: async (...args: unknown[]) => (
      calls.push({ method: "keywordSearch", args }),
      keyword
    ),
    listLive: async () => recent,
    markRecalled:
      markRecalled ??
      (async (...args: unknown[]) => void calls.push({ method: "markRecalled", args })),
  } as Pick<IMemoryRepository, "vectorSearch" | "keywordSearch" | "listLive" | "markRecalled">;
  const embedded: { texts: readonly string[]; version: EmbeddingVersion }[] = [];
  const { spans, tracer } = recordingTracer();
  const index = new MemoryIndex({
    repo: repo as unknown as IMemoryRepository,
    embedder: embedder ?? {
      embed: async (texts, version) => {
        embedded.push({ texts, version });
        return texts.map(() => new Float32Array(version.dim));
      },
    },
    versions: { get: async () => active },
    wantedVersion: null,
  });
  const recall = new MemoryRecall({
    repo,
    index,
    ranking: rank,
    tracer,
    clock: fakeClock(NOW),
  });
  return { recall, calls, embedded, spans };
}

test("embeds the query with the active Embedding version and searches the Envelope's user", async () => {
  const s = setup();

  await s.recall.recall({ text: "green tea", limit: 5 }, envelope);

  expect(s.embedded).toEqual([{ texts: ["green tea"], version: V }]);
  const vector = s.calls.find((c) => c.method === "vectorSearch")!;
  expect(vector.args[0]).toBe("u1");
  expect(vector.args[2]).toEqual(V);
  expect(vector.args.slice(3)).toEqual([RECALL_SEARCH_K, NOW]);
  expect(s.calls.find((c) => c.method === "keywordSearch")!.args).toEqual([
    "u1",
    "green tea",
    RECALL_SEARCH_K,
    NOW,
  ]);
});

test("fuses both searches: a Memory found by both outranks one found by one", async () => {
  const a = memory("a");
  const b = memory("b");
  const c = memory("c");
  const s = setup({ vector: [a, b], keyword: [b, c] });

  const hits = await s.recall.recall({ text: "q", limit: 5 }, envelope);

  expect(hits.map((h) => h.memory.id)).toEqual(["b", "a", "c"]);
  expect(hits[0]!.score).toBeGreaterThan(hits[1]!.score);
});

test("each hit carries its fused relevance: 1 for the top of both searches, lower for a single-list hit", async () => {
  const a = memory("a");
  const b = memory("b");
  const s = setup({
    vector: [a, b],
    keyword: [a],
    ranking: { weights: { relevance: 0.5, recency: 0.5, importance: 0 }, halfLifeDays: 30 },
  });

  const hits = await s.recall.recall({ text: "q", limit: 5 }, envelope);

  expect(hits.map((h) => [h.memory.id, h.relevance])).toEqual([
    ["a", 1],
    ["b", 1 / 62 / (2 / 61)],
  ]);
});

test("order `relevance` ignores importance and recency, unlike the configured ranking", async () => {
  const important = memory("important", { importance: 1 });
  const plain = memory("plain", { importance: 0 });
  const s = setup({
    vector: [plain, important],
    ranking: { weights: { relevance: 1, recency: 0, importance: 5 }, halfLifeDays: 30 },
  });

  const ranked = await s.recall.recall({ text: "q", limit: 5 }, envelope);
  const byRelevance = await s.recall.recall({ text: "q", limit: 5 }, envelope, {
    order: "relevance",
  });

  expect(ranked.map((h) => h.memory.id)).toEqual(["important", "plain"]);
  expect(byRelevance.map((h) => h.memory.id)).toEqual(["plain", "important"]);
});

test("stamps last_recalled_at on the returned hits only", async () => {
  const s = setup({ keyword: [memory("a"), memory("b"), memory("c")] });

  await s.recall.recall({ text: "q", limit: 2 }, envelope);

  expect(s.calls.find((c) => c.method === "markRecalled")!.args).toEqual(["u1", ["a", "b"], NOW]);
});

test("does not stamp last_recalled_at for relevance-ordered lookups (Extraction candidates)", async () => {
  const s = setup({ keyword: [memory("a")] });

  await s.recall.recall({ text: "q", limit: 5 }, envelope, { order: "relevance" });

  expect(s.calls.some((c) => c.method === "markRecalled")).toBe(false);
});

test("Recall returns without waiting for the last_recalled_at write", async () => {
  const s = setup({ keyword: [memory("a")], markRecalled: () => new Promise<void>(() => {}) });

  const hits = await s.recall.recall({ text: "q", limit: 5 }, envelope);

  expect(hits.map((h) => h.memory.id)).toEqual(["a"]);
});

test("a failed last_recalled_at write does not fail Recall and is noted on the span", async () => {
  const s = setup({
    keyword: [memory("a")],
    markRecalled: async () => Promise.reject(new Error("db busy")),
  });

  const hits = await s.recall.recall({ text: "q", limit: 5 }, envelope);
  await Promise.resolve();
  await Promise.resolve();

  expect(hits).toHaveLength(1);
  expect(s.spans.find((sp) => sp.name === "recall")!.attributes["recall.mark_failed"]).toBe(true);
});

test("returns at most `limit` hits", async () => {
  const s = setup({ keyword: [memory("a"), memory("b"), memory("c")] });

  expect(
    (await s.recall.recall({ text: "q", limit: 2 }, envelope)).map((h) => h.memory.id),
  ).toEqual(["a", "b"]);
});

test("keeps only the asked kinds", async () => {
  const s = setup({ keyword: [memory("a", { kind: "episodic" }), memory("b")] });

  const hits = await s.recall.recall({ text: "q", limit: 5, kinds: ["semantic"] }, envelope);

  expect(hits.map((h) => h.memory.id)).toEqual(["b"]);
});

test("never returns another user's, a superseded or an expired Memory, even if the store returns one", async () => {
  const s = setup({
    keyword: [
      memory("other", { userId: "u2" }),
      memory("old", { supersededBy: "new" }),
      memory("gone", { expiresAt: "2026-05-31T00:00:00.000Z" }),
      memory("ok", { expiresAt: "2026-07-01T00:00:00.000Z" }),
    ],
  });

  expect(
    (await s.recall.recall({ text: "q", limit: 5 }, envelope)).map((h) => h.memory.id),
  ).toEqual(["ok"]);
});

test("with no active version yet, recalls by keyword only without embedding", async () => {
  const s = setup({ active: null, keyword: [memory("a")] });

  const hits = await s.recall.recall({ text: "q", limit: 5 }, envelope);

  expect(hits.map((h) => h.memory.id)).toEqual(["a"]);
  expect(s.embedded).toEqual([]);
  expect(s.calls.map((c) => c.method).filter((m) => m !== "markRecalled")).toEqual([
    "keywordSearch",
  ]);
});

test("records a `recall` span under the given parent with hits and version, and no query text", async () => {
  const s = setup({ keyword: [memory("a"), memory("b")] });
  const parent: ITraceSpan = {
    setAttribute: () => undefined,
    setError: () => undefined,
    end: () => undefined,
  };

  await s.recall.recall({ text: "secret query", limit: 5 }, envelope, { parent });

  expect(s.spans).toHaveLength(1);
  expect(s.spans[0]!.name).toBe("recall");
  expect(s.spans[0]!.options.parent).toBe(parent);
  expect(s.spans[0]!.attributes).toEqual({ "recall.hits": 2, "recall.version": "fake@2" });
  expect(JSON.stringify(s.spans)).not.toContain("secret query");
});

test("an embedder failure falls back to keyword hits and recent Semantic memories", async () => {
  const s = setup({
    embedder: { embed: async () => Promise.reject(new TypeError("down")) },
    keyword: [memory("k")],
    recent: [memory("r")],
  });

  const hits = await s.recall.recall({ text: "q", limit: 5 }, envelope);

  expect(hits.map((h) => h.memory.id).toSorted()).toEqual(["k", "r"]);
  expect(s.spans[0]!.attributes["recall.degraded"]).toBe(true);
});

test("only hits standing in for vector results are marked, not keyword-only or healthy ones", async () => {
  const lists = { keyword: [memory("k")], recent: [memory("r")], vector: [memory("v")] };
  const down = setup({
    ...lists,
    embedder: { embed: async () => Promise.reject(new TypeError("down")) },
  });
  const healthy = setup(lists);

  const marked = async (s: typeof down) =>
    (await s.recall.recall({ text: "q", limit: 5 }, envelope))
      .map((h) => [h.memory.id, h.standIn === true] as const)
      .toSorted(([a], [b]) => a.localeCompare(b));

  expect(await marked(down)).toEqual([
    ["k", false],
    ["r", true],
  ]);
  expect(await marked(healthy)).toEqual([
    ["k", false],
    ["v", false],
  ]);
});
