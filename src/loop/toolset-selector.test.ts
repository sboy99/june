import { expect, test } from "bun:test";

import type { EmbeddingVersion, IEmbedder, ITool, ITracer, Policy } from "@june/core";

import { ToolsetSelector, type ToolsetSelectorDeps } from "./toolset-selector.ts";

const VERSION: EmbeddingVersion = { model: "words", dim: 0 };

/** Bag of words over a growing vocabulary: texts that share words are close, others orthogonal. */
class FakeEmbedder implements IEmbedder {
  private readonly vocabulary = new Map<string, number>();
  private static readonly DIM = 256;
  public async embed(texts: readonly string[]): Promise<readonly Float32Array[]> {
    return texts.map((text) => {
      const vector = new Float32Array(FakeEmbedder.DIM);
      for (const word of text.toLowerCase().match(/[a-z]+/g) ?? []) {
        if (!this.vocabulary.has(word)) this.vocabulary.set(word, this.vocabulary.size);
        const slot = this.vocabulary.get(word)!;
        vector[slot] = (vector[slot] ?? 0) + 1;
      }
      return vector;
    });
  }
}

interface RecordedSpan {
  readonly name: string;
  readonly attributes: Record<string, string | number | boolean>;
}

/** Keeps every span with its attributes. */
class InMemorySpanExporter {
  readonly spans: RecordedSpan[] = [];
}

class Tracer implements ITracer {
  constructor(private readonly exporter: InMemorySpanExporter) {}
  public startSpan(name: string) {
    const span: RecordedSpan = { name, attributes: {} };
    this.exporter.spans.push(span);
    return {
      setAttribute: (k: string, v: string | number | boolean) => (span.attributes[k] = v),
      setError: () => {},
      end: () => {},
    };
  }
}

const DESCRIPTIONS = {
  files: "read write list files in the workspace",
  exec: "run a shell command or script",
  web: "open a web page url and browse the internet",
};

const tool = (name: string, toolset: string, description = name): ITool => ({
  name,
  toolset,
  description,
  risk: "low",
  parameters: {},
  execute: async () => ({ ok: true, output: "" }),
});

const TOOLS = [
  tool("files.read", "files"),
  tool("shell", "exec"),
  tool("browser", "web"),
  tool("mcp.weather.forecast", "weather", "weather forecast rain temperature"),
  tool("mcp.weather.alerts", "weather", "storm alerts"),
];
const POLICY: Policy = {
  principal: "user",
  grant: TOOLS.map((t) => ({ tool: t.name, verdict: "allow" as const })),
  budgets: { maxSteps: 1, maxTokens: 1, maxCostUsd: 1, maxWallMs: 1, approvalTimeoutMs: 1 },
};

class CountingEmbedder implements IEmbedder {
  calls: string[][] = [];
  constructor(private readonly inner: IEmbedder = new FakeEmbedder()) {}
  public embed(
    texts: readonly string[],
    version: EmbeddingVersion,
    role?: "query" | "document",
  ): Promise<readonly Float32Array[]> {
    this.calls.push([...texts]);
    return this.inner.embed(texts, version, role);
  }
}

function selector(overrides: Partial<ToolsetSelectorDeps> = {}) {
  const exporter = new InMemorySpanExporter();
  const deps: ToolsetSelectorDeps = {
    embedder: new FakeEmbedder(),
    versions: { get: async () => VERSION },
    tracer: new Tracer(exporter),
    threshold: 0.3,
    maxMatched: 3,
    budgetTokens: 10_000,
    descriptions: DESCRIPTIONS,
    ...overrides,
  };
  return { selector: new ToolsetSelector(deps), exporter };
}

test("a query about the web is offered the pinned files toolset and web, nothing else", async () => {
  const { selector: s } = selector();

  const selection = await s.select(POLICY, TOOLS, { text: "browse this web page url" }, {});

  expect(selection).toEqual({ mode: "matched", toolsets: ["files", "web"] });
});

test("a query with a link is offered the web toolset even when the words do not match it", async () => {
  const { selector: s } = selector();

  const selection = await s.select(
    POLICY,
    TOOLS,
    { text: "summarize https://example.com/post/42 for me" },
    {},
  );

  expect(selection.toolsets).toEqual(["files", "web"]);
});

test("a link does not offer the web toolset when the Grant does not allow it", async () => {
  const { selector: s } = selector();
  const policy: Policy = { ...POLICY, grant: [{ tool: "files.read", verdict: "allow" }] };

  const selection = await s.select(policy, TOOLS, { text: "read https://example.com" }, {});

  expect(selection.toolsets).toEqual(["files"]);
});

test("a toolset without a known description is matched on its tools' descriptions (an MCP server)", async () => {
  const { selector: s } = selector();

  const selection = await s.select(
    POLICY,
    TOOLS,
    { text: "any storm alerts or rain forecast" },
    {},
  );

  expect(selection.toolsets).toEqual(["files", "weather"]);
});

test("the previous Turn's message is matched with the new one, and toolsets it called stay offered", async () => {
  const { selector: s } = selector();

  const selection = await s.select(
    POLICY,
    TOOLS,
    {
      text: "and then?",
      previous: "run this shell command",
      calledTools: ["browser", "unknown.tool"],
    },
    {},
  );

  expect(selection.toolsets).toEqual(["files", "web", "exec"]);
});

test("a toolset outside the Grant is never selected, even when called before or matched", async () => {
  const { selector: s } = selector();
  const policy: Policy = {
    ...POLICY,
    grant: [
      { tool: "files.read", verdict: "allow" },
      { tool: "shell", verdict: "deny" },
    ],
  };

  const selection = await s.select(
    policy,
    TOOLS,
    { text: "run a shell command", calledTools: ["browser"] },
    {},
  );

  expect(selection.toolsets).toEqual(["files"]);
});

test("with the embedder down every granted tool is offered, and the span and a warning say why", async () => {
  const failing: IEmbedder = { embed: async () => Promise.reject(new Error("down")) };
  const warnings: string[] = [];
  const { selector: s, exporter } = selector({
    embedder: failing,
    warn: (message) => warnings.push(message),
  });

  const selection = await s.select(POLICY, TOOLS, { text: "browse the web" }, {});

  expect(selection).toEqual({ mode: "fallback", toolsets: null });
  const span = exporter.spans.find((sp) => sp.name === "tools.select");
  expect(span?.attributes["tools.selection"]).toBe("fallback");
  expect(span?.attributes["tools.select.error"]).toBe("Error: down");
  expect(warnings).toEqual(["tools.select fell back to every granted tool: Error: down"]);
});

test("with no active Embedding version every granted tool is offered as a fallback", async () => {
  const { selector: s } = selector({ versions: { get: async () => null } });

  expect(await s.select(POLICY, TOOLS, { text: "browse the web" }, {})).toEqual({
    mode: "fallback",
    toolsets: null,
  });
});

test("toolset descriptions are embedded once per Embedding version; the query once per selection", async () => {
  const embedder = new CountingEmbedder();
  const { selector: s } = selector({ embedder });

  await s.select(POLICY, TOOLS, { text: "browse the web" }, {});
  await s.select(POLICY, TOOLS, { text: "run a command" }, {});

  expect(embedder.calls).toHaveLength(3);
  expect(embedder.calls.filter((texts) => texts.includes(DESCRIPTIONS.web))).toHaveLength(1);
  expect(embedder.calls.filter((texts) => texts.length === 1).map((texts) => texts[0])).toEqual([
    "browse the web",
    "run a command",
  ]);
});

test("the query and the toolset descriptions are embedded at the same time", async () => {
  // Arrange
  const inner = new FakeEmbedder();
  const pending: (() => void)[] = [];
  const started: string[] = [];
  const gated: IEmbedder = {
    embed: (texts, _version, role) => {
      started.push(role ?? "document");
      return new Promise((resolve) => pending.push(() => resolve(inner.embed(texts))));
    },
  };
  const { selector: s } = selector({ embedder: gated });

  // Act
  const selecting = s.select(POLICY, TOOLS, { text: "browse the web" }, {});
  await Bun.sleep(0);
  const startedBeforeAnyFinished = [...started].sort();
  for (const release of pending) release();
  await selecting;

  // Assert
  expect(startedBeforeAnyFinished).toEqual(["document", "query"]);
});

test("the span records the mode and the selected toolsets", async () => {
  const { selector: s, exporter } = selector();

  await s.select(POLICY, TOOLS, { text: "browse this web page url" }, { traceId: "t1" });

  expect(exporter.spans.find((sp) => sp.name === "tools.select")?.attributes).toMatchObject({
    "tools.selection": "matched",
    "tools.toolsets": "files,web",
  });
});
