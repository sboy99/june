import { cosineSimilarity, embeddingVersionKey, estimateToolSpecsTokens, PINNED_TOOLSETS, withSpan } from "@june/core";
import type { EmbeddingVersion, IEmbedder, ITool, ITraceSpan, ITracer, Policy, ToolQuery, ToolSelection } from "@june/core";
import { isGranted, offeredTools } from "./offered-tools.ts";
import { pickToolsets, type ToolsetCandidate } from "./pick-toolsets.ts";

const FALLBACK: ToolSelection = { mode: "fallback", toolsets: null };

export interface ToolsetSelectorDeps {
  readonly embedder: IEmbedder;
  /** The active Embedding version, as `ActiveVersionCache` serves it. None means no matching: fallback. */
  readonly versions: { get(): Promise<EmbeddingVersion | null> };
  readonly tracer: ITracer;
  /** Minimum cosine similarity for a toolset to be matched (`JUNE_TOOLSET_THRESHOLD`). */
  readonly threshold: number;
  /** At most this many matched toolsets besides the pinned core (`JUNE_TOOLSET_MAX`). */
  readonly maxMatched: number;
  /** Tokens the offered specs may take (`JUNE_TOOL_TOKENS`, a share of the Tier window). */
  readonly budgetTokens: number;
  /** What each built-in toolset is for. Any other toolset (an MCP server) is described by its tools. */
  readonly descriptions: Readonly<Record<string, string>>;
}

export interface SelectScope {
  readonly traceId?: string;
  readonly parent?: ITraceSpan;
}

interface Toolset {
  readonly name: string;
  readonly description: string;
  readonly tokens: number;
}

/** Adds the vectors; cosine similarity ignores the length, so this matches both texts together. */
function sumVectors(vectors: readonly Float32Array[]): Float32Array {
  const sum = new Float32Array(vectors[0]?.length ?? 0);
  for (const v of vectors) v.forEach((x, i) => (sum[i] = (sum[i] ?? 0) + x));
  return sum;
}

/**
 * Picks the toolsets a Loop offers by intent: the query is embedded and compared with each granted
 * toolset's description (embedded once per Embedding version). The pinned core and the toolsets
 * the previous Turn called are always kept; matched toolsets are added best first within the cap
 * and the tool budget. Any failure offers every granted tool (`fallback`): selection saves tokens,
 * it is never a security control. Selection only narrows what the Grant already offers.
 */
export class ToolsetSelector {
  /** Description vectors by Embedding version, toolset and description. */
  private readonly vectors = new Map<string, Float32Array>();

  constructor(private readonly deps: ToolsetSelectorDeps) {}

  select(policy: Policy, tools: readonly ITool[], query: ToolQuery, scope: SelectScope): Promise<ToolSelection> {
    const options = { ...(scope.traceId ? { traceId: scope.traceId } : {}), ...(scope.parent ? { parent: scope.parent } : {}) };
    return withSpan(this.deps.tracer, "tools.select", options, async (span) => {
      const selection = await this.match(policy, tools, query).catch(() => FALLBACK);
      span.setAttribute("tools.selection", selection.mode);
      if (selection.toolsets) span.setAttribute("tools.toolsets", selection.toolsets.join(","));
      return selection;
    });
  }

  private async match(policy: Policy, tools: readonly ITool[], query: ToolQuery): Promise<ToolSelection> {
    const version = await this.deps.versions.get();
    if (!version) return FALLBACK;
    const toolsets = this.grantedToolsets(policy, tools);
    const queryVector = await this.queryVector(query, version);
    const descriptionVectors = await this.descriptionVectors(toolsets, version);
    const candidates: ToolsetCandidate[] = toolsets.map((t, i) => ({
      name: t.name,
      tokens: t.tokens,
      score: cosineSimilarity(queryVector, descriptionVectors[i]!),
    }));
    const called = tools.filter((t) => query.calledTools?.includes(t.name)).map((t) => t.toolset);
    const kept = [...PINNED_TOOLSETS, ...called];
    const { threshold, maxMatched, budgetTokens } = this.deps;
    return { mode: "matched", toolsets: pickToolsets(candidates, { kept, threshold, maxMatched, budgetTokens }) };
  }

  /** Each toolset with at least one granted tool, in registry order, with the size of its offered specs. */
  private grantedToolsets(policy: Policy, tools: readonly ITool[]): readonly Toolset[] {
    const names = [...new Set(tools.filter((t) => isGranted(policy, t)).map((t) => t.toolset))];
    return names.map((name) => {
      const members = tools.filter((t) => t.toolset === name);
      const description = this.deps.descriptions[name] ?? members.map((t) => t.description).join("\n");
      const tokens = estimateToolSpecsTokens(offeredTools(policy, tools, { mode: "matched", toolsets: [name] }));
      return { name, description, tokens };
    });
  }

  private async queryVector(query: ToolQuery, version: EmbeddingVersion): Promise<Float32Array> {
    const texts = query.previous ? [query.text, query.previous] : [query.text];
    const vectors = await this.deps.embedder.embed(texts, version, "query");
    if (vectors.length !== texts.length) throw new Error("embedder returned no vector");
    return sumVectors(vectors);
  }

  /** One embed call for every description not cached for this version yet. */
  private async descriptionVectors(toolsets: readonly Toolset[], version: EmbeddingVersion): Promise<readonly Float32Array[]> {
    const keyOf = (t: Toolset): string => `${embeddingVersionKey(version)}:${t.name}:${t.description}`;
    const missing = toolsets.filter((t) => !this.vectors.has(keyOf(t)));
    if (missing.length > 0) {
      const vectors = await this.deps.embedder.embed(missing.map((t) => t.description), version);
      if (vectors.length !== missing.length) throw new Error("embedder returned no vector");
      missing.forEach((t, i) => this.vectors.set(keyOf(t), vectors[i]!));
    }
    return toolsets.map((t) => this.vectors.get(keyOf(t))!);
  }
}
