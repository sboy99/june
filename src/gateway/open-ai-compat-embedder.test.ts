import { expect, test } from "bun:test";

import type { ITracer, ITraceSpanOptions } from "../core";
import { EmbedderError } from "./embedder-error.ts";
import { OpenAiCompatEmbedder } from "./open-ai-compat-embedder.ts";

const API_KEY = "sk-embed-CANARY";
const version = { model: "embed-small", dim: 3 };

interface RecordedSpan {
  name: string;
  attributes: Record<string, string | number | boolean>;
  error: string | undefined;
  ended: boolean;
}

/** Recording tracer; modules may not import `obs`, so the test supplies its own ITracer. */
function recordingTracer() {
  const spans: RecordedSpan[] = [];
  const tracer: ITracer = {
    startSpan(name: string, options: ITraceSpanOptions = {}) {
      const span: RecordedSpan = {
        name,
        attributes: { ...options.attributes },
        error: undefined,
        ended: false,
      };
      spans.push(span);
      return {
        setAttribute: (key, value) => void (span.attributes[key] = value),
        setError: (message) => void (span.error = message),
        end: () => void (span.ended = true),
      };
    },
  };
  return { spans, tracer };
}

interface SeenRequest {
  url: string;
  headers: Headers;
  body: { model: string; input: string[]; input_type?: string };
}

type Responder = (
  body: SeenRequest["body"],
  signal: AbortSignal | undefined,
) => Response | Promise<Response>;

/** A fake `fetch` that records each request and answers with `respond`. */
function fakeFetch(respond: Responder) {
  const seen: SeenRequest[] = [];
  const doFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as SeenRequest["body"];
    seen.push({ url: String(url), headers: new Headers(init?.headers), body });
    return respond(body, init?.signal ?? undefined);
  }) as typeof fetch;
  return { seen, doFetch };
}

/** Embeds each input as [i, i, i] where i is its position in the whole call, shuffled on the wire. */
const echoVectors =
  (dim: number, offset: { n: number } = { n: 0 }): Responder =>
  (body) => {
    const data = body.input.map((_, index) => ({
      index,
      embedding: Array(dim).fill(offset.n + index),
    }));
    offset.n += body.input.length;
    return Response.json({ data: data.reverse() });
  };

function build(respond: Responder, timeoutMs = 1000, type?: "symmetric" | "asymmetric") {
  const { spans, tracer } = recordingTracer();
  const { seen, doFetch } = fakeFetch(respond);
  const embedder = new OpenAiCompatEmbedder({
    baseUrl: "http://embed.test/v1/",
    apiKey: API_KEY,
    timeoutMs,
    type,
    tracer,
    fetch: doFetch,
  });
  return { embedder, spans, seen };
}

test("posts texts to /embeddings with the version's model and the key, and returns vectors in order", async () => {
  const { embedder, seen } = build(echoVectors(3));

  const vectors = await embedder.embed(["a", "b"], version);

  expect(vectors.map((v) => Array.from(v))).toEqual([
    [0, 0, 0],
    [1, 1, 1],
  ]);
  expect(vectors[0]).toBeInstanceOf(Float32Array);
  expect(seen).toHaveLength(1);
  expect(seen[0]!.url).toBe("http://embed.test/v1/embeddings");
  expect(seen[0]!.body).toEqual({ model: "embed-small", input: ["a", "b"] });
  expect(seen[0]!.headers.get("authorization")).toBe(`Bearer ${API_KEY}`);
});

test("symmetric sends no input_type, whatever the role", async () => {
  const { embedder, seen } = build(echoVectors(3), 1000, "symmetric");

  await embedder.embed(["a"], version, "query");

  expect(seen[0]!.body).toEqual({ model: "embed-small", input: ["a"] });
});

test.each([
  ["query", "query"],
  ["document", "passage"],
] as const)("asymmetric sends input_type for role %s as %s", async (role, inputType) => {
  const { embedder, seen } = build(echoVectors(3), 1000, "asymmetric");

  await embedder.embed(["a"], version, role);

  expect(seen[0]!.body).toEqual({ model: "embed-small", input: ["a"], input_type: inputType });
});

test("asymmetric embeds as a document when no role is given", async () => {
  const { embedder, seen } = build(echoVectors(3), 1000, "asymmetric");

  await embedder.embed(["a"], version);

  expect(seen[0]!.body).toMatchObject({ input_type: "passage" });
});

test("batches at most 64 texts per request and keeps the overall order", async () => {
  const { embedder, seen } = build(echoVectors(3, { n: 0 }));
  const texts = Array.from({ length: 130 }, (_, i) => `text ${i}`);

  const vectors = await embedder.embed(texts, version);

  expect(seen.map((r) => r.body.input.length)).toEqual([64, 64, 2]);
  expect(vectors).toHaveLength(130);
  expect(vectors.map((v) => v[0])).toEqual(texts.map((_, i) => i));
});

test("makes no request for no texts", async () => {
  const { embedder, seen } = build(echoVectors(3));
  expect(await embedder.embed([], version)).toEqual([]);
  expect(seen).toHaveLength(0);
});

test("uses the model of the version passed on each call", async () => {
  const { embedder, seen } = build(echoVectors(5));
  await embedder.embed(["a"], { model: "embed-large", dim: 5 });
  expect(seen[0]!.body.model).toBe("embed-large");
});

test("rejects a vector of the wrong dimension", async () => {
  const { embedder } = build(echoVectors(4));
  const failure = embedder.embed(["a"], version);
  await expect(failure).rejects.toBeInstanceOf(EmbedderError);
  await expect(embedder.embed(["a"], version)).rejects.toThrow(/dimension 4, expected 3/);
});

test("rejects a response with the wrong number of vectors", async () => {
  const { embedder } = build(() => Response.json({ data: [{ index: 0, embedding: [1, 2, 3] }] }));
  await expect(embedder.embed(["a", "b"], version)).rejects.toBeInstanceOf(EmbedderError);
});

test("rejects an unreadable response", async () => {
  const { embedder } = build(() => new Response("not json"));
  await expect(embedder.embed(["a"], version)).rejects.toBeInstanceOf(EmbedderError);
});

test("maps an HTTP failure to safe text without the provider's body or the key", async () => {
  const { embedder } = build(() => new Response(`bad key ${API_KEY}`, { status: 401 }));
  const error = await embedder.embed(["a"], version).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(EmbedderError);
  expect((error as EmbedderError).message).toBe("Embedding provider rejected credentials");
  expect((error as EmbedderError).status).toBe(401);
});

test("maps a network failure to safe text", async () => {
  const { embedder } = build(() => {
    throw new Error(`connect failed with ${API_KEY}`);
  });
  const error = await embedder.embed(["a"], version).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(EmbedderError);
  expect(String((error as Error).message)).not.toContain("CANARY");
});

test("times out a slow request with safe text", async () => {
  const { embedder } = build(
    (_body, signal) =>
      new Promise<Response>((_resolve, reject) => {
        signal?.addEventListener("abort", () => reject(signal.reason));
      }),
    20,
  );
  const error = await embedder.embed(["a"], version).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(EmbedderError);
  expect((error as Error).message).toBe("Embedding provider timed out");
});

test("records an embed span with model, count and dimension and no text", async () => {
  const { embedder, spans } = build(echoVectors(3));

  await embedder.embed(["secret diary entry", "another"], version);

  expect(spans).toHaveLength(1);
  expect(spans[0]).toMatchObject({
    name: "embed",
    attributes: { "embed.model": "embed-small", "embed.count": 2, "embed.dim": 3 },
    error: undefined,
    ended: true,
  });
  expect(JSON.stringify(spans)).not.toContain("diary");
});

test("marks the span failed with the error name only, never the key", async () => {
  const { embedder, spans } = build(() => new Response(API_KEY, { status: 500 }));
  await embedder.embed(["a"], version).catch(() => undefined);
  expect(spans[0]).toMatchObject({ error: "EmbedderError", ended: true });
  expect(JSON.stringify(spans)).not.toContain("CANARY");
});

test("reports a degraded hosted function as unavailable and retryable, not a bad request", async () => {
  const detail = "Function id 'x': DEGRADED function cannot be invoked";
  const { embedder } = build(() => Response.json({ status: 400, detail }, { status: 400 }));

  const error = await embedder.embed(["a"], version).catch((e: unknown) => e);

  expect((error as EmbedderError).message).toBe("Embedding provider is unavailable");
  expect((error as EmbedderError).retryable).toBe(true);
});
