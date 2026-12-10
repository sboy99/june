import type { IClock } from "@june/core";
import { z } from "zod";

export const RECALL_THRESHOLD = 0.8;
/** How many of the top Recall hits a query may use to find its expected ids. */
export const RECALL_K = 5;

const suiteSchema = z
  .object({
    memories: z
      .array(
        z.object({
          id: z.string().min(1),
          kind: z.enum(["semantic", "episodic"]),
          content: z.string().min(1),
        }),
      )
      .min(1),
    queries: z
      .array(
        z.object({
          id: z.string().min(1),
          query: z.string().min(1),
          expected: z.array(z.string().min(1)).min(1),
        }),
      )
      .min(1),
  })
  .superRefine((suite, ctx) => {
    const ids = new Set(suite.memories.map((m) => m.id));
    if (ids.size !== suite.memories.length)
      ctx.addIssue({ code: "custom", message: "duplicate memory id" });
    for (const q of suite.queries) {
      for (const id of q.expected) {
        if (!ids.has(id))
          ctx.addIssue({ code: "custom", message: `query ${q.id} expects unseeded memory ${id}` });
      }
    }
  });

export type RecallSuite = z.infer<typeof suiteSchema>;

export interface RecallScore {
  /** Mean over queries of the share of expected ids found in the top `RECALL_K`. */
  readonly score: number;
  readonly total: number;
  readonly failed: readonly string[];
  readonly threshold: number;
  readonly meetsThreshold: boolean;
}

/** Returns memory ids, best first, for a query text. */
export type RecallFn = (query: string) => Promise<readonly string[]>;

/** One Recall hit as the Context Builder sees it: the memory id and its fused relevance (0 to 1). */
export interface RelevanceHit {
  readonly id: string;
  readonly relevance: number;
}

/** Returns the hits the Context Builder would get for a query text, best first. */
export type RecallHitsFn = (query: string) => Promise<readonly RelevanceHit[]>;

/** What one relevance floor would let through, averaged over the suite's queries. */
export interface FloorRow {
  readonly floor: number;
  /** Share of expected ids among the hits at or above the floor: what could still reach the model. */
  readonly recall: number;
  /** Unexpected hits at or above the floor per query: Memories the model would get for nothing. */
  readonly noise: number;
}

/** For each floor, how much of the suite it keeps and how much noise it still sends. */
export async function sweepFloors(
  suite: RecallSuite,
  hits: RecallHitsFn,
  floors: readonly number[],
): Promise<readonly FloorRow[]> {
  const answers = await Promise.all(
    suite.queries.map(async (q) => ({ q, hits: await hits(q.query) })),
  );
  const total = suite.queries.length;
  return floors.map((floor) => {
    let recall = 0;
    let noise = 0;
    for (const { q, hits: found } of answers) {
      const sent = found.filter((h) => h.relevance >= floor);
      recall += q.expected.filter((id) => sent.some((h) => h.id === id)).length / q.expected.length;
      noise += sent.filter((h) => !q.expected.includes(h.id)).length;
    }
    return { floor, recall: recall / total, noise: noise / total };
  });
}

export async function loadRecallSuite(path: string): Promise<RecallSuite> {
  return suiteSchema.parse(await Bun.file(path).json());
}

/** A recall that throws counts as a miss for that query. */
export async function scoreRecall(suite: RecallSuite, recall: RecallFn): Promise<RecallScore> {
  const failed: string[] = [];
  let sum = 0;
  for (const q of suite.queries) {
    let found = 0;
    try {
      const top = new Set((await recall(q.query)).slice(0, RECALL_K));
      found = q.expected.filter((id) => top.has(id)).length / q.expected.length;
    } catch {
      found = 0;
    }
    sum += found;
    if (found < 1) failed.push(q.id);
  }
  const total = suite.queries.length;
  const score = sum / total;
  return {
    score,
    total,
    failed,
    threshold: RECALL_THRESHOLD,
    meetsThreshold: score >= RECALL_THRESHOLD,
  };
}

export async function writeRecallScore(
  path: string,
  result: RecallScore,
  clock: IClock,
): Promise<void> {
  await Bun.write(
    path,
    `${JSON.stringify({ ...result, writtenAt: clock.now().toISOString() }, null, 2)}\n`,
  );
}
