import type { IClock } from "@june/core";
import { z } from "zod";

const expectSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("add"), includes: z.array(z.string().min(1)).min(1) }),
  z.object({
    type: z.literal("supersede"),
    target: z.string().min(1),
    includes: z.array(z.string().min(1)).min(1),
  }),
  z.object({ type: z.literal("forget"), target: z.string().min(1) }),
  z.object({ type: z.literal("none") }),
]);

const caseSchema = z.object({
  id: z.string().min(1),
  category: z.enum(["add", "supersede", "forget", "none"]),
  /** Semantic memories the user already has; the model sees them as candidates. */
  seeded: z.array(z.object({ id: z.string().min(1), content: z.string().min(1) })),
  /** The scripted Turn: what the user said and what the assistant replied. */
  user: z.string().min(1),
  reply: z.string().min(1),
  expect: expectSchema,
});

export type ExtractionCase = z.infer<typeof caseSchema>;
export type ExtractionCategory = ExtractionCase["category"];

/** One stored memory row after Extraction ran. A forgotten memory has no row. */
export interface MemoryRow {
  readonly id: string;
  readonly content: string;
  readonly supersededBy: string | null;
}

export interface ExtractionOutcome {
  readonly memories: readonly MemoryRow[];
}

export interface ExtractionScore {
  /** Share of cases whose operations matched. Recorded, not gated. */
  readonly score: number;
  readonly passed: number;
  readonly total: number;
  readonly failed: readonly string[];
  readonly byCategory: Readonly<
    Record<ExtractionCategory, { readonly passed: number; readonly total: number }>
  >;
}

export type RunExtractionCase = (testCase: ExtractionCase) => Promise<ExtractionOutcome>;

export async function loadExtractionCases(path: string): Promise<readonly ExtractionCase[]> {
  return z.array(caseSchema).parse(await Bun.file(path).json());
}

const hasAll = (content: string, words: readonly string[]): boolean => {
  const lower = content.toLowerCase();
  return words.every((w) => lower.includes(w.toLowerCase()));
};

export function checkExtraction(
  testCase: ExtractionCase,
  { memories }: ExtractionOutcome,
): boolean {
  const seeded = new Set(testCase.seeded.map((m) => m.id));
  const fresh = memories.filter((m) => !seeded.has(m.id));
  const liveFresh = fresh.filter((m) => m.supersededBy === null);
  const { expect: want } = testCase;
  switch (want.type) {
    case "add":
      return liveFresh.some((m) => hasAll(m.content, want.includes));
    case "supersede": {
      const target = memories.find((m) => m.id === want.target);
      return (
        target?.supersededBy != null && liveFresh.some((m) => hasAll(m.content, want.includes))
      );
    }
    case "forget":
      return !memories.some((m) => m.id === want.target);
    case "none":
      return (
        fresh.length === 0 &&
        testCase.seeded.every((s) => memories.some((m) => m.id === s.id && m.supersededBy === null))
      );
  }
}

/** A run that throws (provider down, invalid model output after retries) fails that case. */
export async function scoreExtraction(
  cases: readonly ExtractionCase[],
  run: RunExtractionCase,
): Promise<ExtractionScore> {
  const failed: string[] = [];
  const byCategory = {
    add: { passed: 0, total: 0 },
    supersede: { passed: 0, total: 0 },
    forget: { passed: 0, total: 0 },
    none: { passed: 0, total: 0 },
  };
  for (const testCase of cases) {
    let ok = false;
    try {
      ok = checkExtraction(testCase, await run(testCase));
    } catch {
      ok = false;
    }
    const bucket = byCategory[testCase.category];
    byCategory[testCase.category] = {
      passed: bucket.passed + (ok ? 1 : 0),
      total: bucket.total + 1,
    };
    if (!ok) failed.push(testCase.id);
  }
  const total = cases.length;
  const passed = total - failed.length;
  return { score: total === 0 ? 0 : passed / total, passed, total, failed, byCategory };
}

export async function writeExtractionScore(
  path: string,
  result: ExtractionScore,
  clock: IClock,
): Promise<void> {
  await Bun.write(
    path,
    `${JSON.stringify({ ...result, writtenAt: clock.now().toISOString() }, null, 2)}\n`,
  );
}
