import { z } from "zod";
import type { IClock } from "@june/core";

export const RECALL_THRESHOLD = 0.8;
/** How many of the top Recall hits a query may use to find its expected ids. */
export const RECALL_K = 5;

const suiteSchema = z
  .object({
    memories: z.array(z.object({ id: z.string().min(1), kind: z.enum(["semantic", "episodic"]), content: z.string().min(1) })).min(1),
    queries: z
      .array(z.object({ id: z.string().min(1), query: z.string().min(1), expected: z.array(z.string().min(1)).min(1) }))
      .min(1),
  })
  .superRefine((suite, ctx) => {
    const ids = new Set(suite.memories.map((m) => m.id));
    if (ids.size !== suite.memories.length) ctx.addIssue({ code: "custom", message: "duplicate memory id" });
    for (const q of suite.queries) {
      for (const id of q.expected) {
        if (!ids.has(id)) ctx.addIssue({ code: "custom", message: `query ${q.id} expects unseeded memory ${id}` });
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
  return { score, total, failed, threshold: RECALL_THRESHOLD, meetsThreshold: score >= RECALL_THRESHOLD };
}

export async function writeRecallScore(path: string, result: RecallScore, clock: IClock): Promise<void> {
  await Bun.write(path, `${JSON.stringify({ ...result, writtenAt: clock.now().toISOString() }, null, 2)}\n`);
}
