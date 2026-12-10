import {
  cosineSimilarity,
  embeddingCacheKey,
  estimateToolSpecsTokens,
  hasLink,
  LINK_TOOLSETS,
  PINNED_TOOLSETS,
  safeErrorText,
  withSpan,
} from "@june/core";
import type {
  EmbeddingVersion,
  EmbedRole,
  IEmbedder,
  ITool,
  ITracer,
  Policy,
  ToolMatchScope,
  ToolQuery,
  ToolSelection,
} from "@june/core";

import { describeToolset, grantedToolsets, offeredTools } from "./offered-tools.ts";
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
  /** Told why a selection fell back to every granted tool. */
  readonly warn?: (message: string) => void;
}

/** Where a selection is traced: core's `ToolMatchScope`. */
export type SelectScope = ToolMatchScope;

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

/** One vector per text, or a throw: a short answer would misalign texts and vectors. */
async function embedEach(
  embedder: IEmbedder,
  texts: readonly string[],
  version: EmbeddingVersion,
  role?: EmbedRole,
): Promise<readonly Float32Array[]> {
  const vectors = await embedder.embed(texts, version, role);
  if (vectors.length !== texts.length) throw new Error("embedder returned no vector");
  return vectors;
}

/**
 * Picks the toolsets a Loop offers by intent: the query is embedded and compared with each granted
 * toolset's description (embedded once per Embedding version). The pinned core and the toolsets
 * the previous Turn called are always kept; matched toolsets are added best first within the cap
 * and the tool budget. Any failure offers every granted tool (`fallback`): selection saves tokens,
 * it is never a security control. Selection only narrows what the Grant already offers.
 */
export class ToolsetSelector {
  /** Description vectors by `embeddingCacheKey` (version and text); queries are cached by `QueryEmbeddingCache`, bounded, so these never compete with them. */
  private readonly vectors = new Map<string, Float32Array>();

  constructor(private readonly deps: ToolsetSelectorDeps) {}

  public select(
    policy: Policy,
    tools: readonly ITool[],
    query: ToolQuery,
    scope: SelectScope,
  ): Promise<ToolSelection> {
    const options = {
      ...(scope.traceId ? { traceId: scope.traceId } : {}),
      ...(scope.parent ? { parent: scope.parent } : {}),
    };
    return withSpan(this.deps.tracer, "tools.select", options, async (span) => {
      const selection = await this.match(policy, tools, query).catch((error: unknown) => {
        const reason = safeErrorText(error);
        span.setAttribute("tools.select.error", reason);
        this.deps.warn?.(`tools.select fell back to every granted tool: ${reason}`);
        return FALLBACK;
      });
      span.setAttribute("tools.selection", selection.mode);
      if (selection.toolsets) span.setAttribute("tools.toolsets", selection.toolsets.join(","));
      return selection;
    });
  }

  private async match(
    policy: Policy,
    tools: readonly ITool[],
    query: ToolQuery,
  ): Promise<ToolSelection> {
    const version = await this.deps.versions.get();
    if (!version) return FALLBACK;
    const toolsets = this.grantedToolsets(policy, tools);
    // Two embedder calls that share nothing: the query and the descriptions not cached yet.
    const [queryVector, descriptionVectors] = await Promise.all([
      this.queryVector(query, version),
      this.descriptionVectors(toolsets, version),
    ]);
    const candidates: ToolsetCandidate[] = toolsets.map((t, i) => ({
      name: t.name,
      tokens: t.tokens,
      score: cosineSimilarity(queryVector, descriptionVectors[i]!),
    }));
    const called = tools.filter((t) => query.calledTools?.includes(t.name)).map((t) => t.toolset);
    const linked = hasLink(query.text) ? LINK_TOOLSETS : [];
    const kept = [...PINNED_TOOLSETS, ...linked, ...called];
    const { threshold, maxMatched, budgetTokens } = this.deps;
    return {
      mode: "matched",
      toolsets: pickToolsets(candidates, { kept, threshold, maxMatched, budgetTokens }),
    };
  }

  /** Each toolset with at least one granted tool, in registry order, with the size of its offered specs. */
  private grantedToolsets(policy: Policy, tools: readonly ITool[]): readonly Toolset[] {
    return grantedToolsets(policy, tools).map((name) => {
      const description = describeToolset(name, tools, this.deps.descriptions);
      const tokens = estimateToolSpecsTokens(
        offeredTools(policy, tools, { mode: "matched", toolsets: [name] }),
      );
      return { name, description, tokens };
    });
  }

  private async queryVector(query: ToolQuery, version: EmbeddingVersion): Promise<Float32Array> {
    const texts = query.previous ? [query.text, query.previous] : [query.text];
    return sumVectors(await embedEach(this.deps.embedder, texts, version, "query"));
  }

  /** One embed call for every description not cached for this version yet. */
  private async descriptionVectors(
    toolsets: readonly Toolset[],
    version: EmbeddingVersion,
  ): Promise<readonly Float32Array[]> {
    const keyOf = (t: Toolset): string => embeddingCacheKey(version, t.description);
    const missing = toolsets.filter((t) => !this.vectors.has(keyOf(t)));
    if (missing.length > 0) {
      const vectors = await embedEach(
        this.deps.embedder,
        missing.map((t) => t.description),
        version,
      );
      missing.forEach((t, i) => this.vectors.set(keyOf(t), vectors[i]!));
    }
    return toolsets.map((t) => this.vectors.get(keyOf(t))!);
  }
}
