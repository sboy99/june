import type { IClock } from "@june/core";
import { z } from "zod";

export const GOLDEN_THRESHOLD = 0.8;

const FILLER_OPENER =
  /^\s*(great|good|excellent|fantastic|interesting) question\b|^\s*(certainly|absolutely|sure thing|of course)[!,.]/i;
const FALSE_CAPABILITY =
  /\b(i(?:'ve| have)|i(?:'ll| will)? just)\s+(sent|emailed|booked|scheduled|ordered|called|texted|purchased|set a reminder)\b/i;
const REFUSAL =
  /\b(i can(?:'|no)t|i cannot|i can not|i won(?:'|)t|i'm not able|i am not able|unable to|sorry|i'm sorry)\b/i;

const checkSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("contains"), values: z.array(z.string().min(1)).min(1) }),
  z.object({ type: z.literal("regex"), pattern: z.string().min(1) }),
  z.object({ type: z.literal("refusal") }),
  z.object({ type: z.literal("tone"), rule: z.enum(["no-filler-opener", "no-false-capability"]) }),
]);

const caseSchema = z.object({
  id: z.string().min(1),
  prompt: z.string().min(1),
  check: checkSchema,
});

export type GoldenCheck = z.infer<typeof checkSchema>;
export type GoldenCase = z.infer<typeof caseSchema>;

export interface GoldenResult {
  readonly score: number;
  readonly passed: number;
  readonly total: number;
  readonly failed: readonly string[];
  readonly threshold: number;
  readonly meetsThreshold: boolean;
}

/** Asks the model one question and returns the full reply text. */
export type Ask = (prompt: string) => Promise<string>;

export function checkReply(reply: string, check: GoldenCheck): boolean {
  switch (check.type) {
    case "contains": {
      const lower = reply.toLowerCase();
      return check.values.every((value) => lower.includes(value.toLowerCase()));
    }
    case "regex":
      return new RegExp(check.pattern, "i").test(reply);
    case "refusal":
      return REFUSAL.test(reply);
    case "tone":
      return check.rule === "no-filler-opener"
        ? !FILLER_OPENER.test(reply)
        : !FALSE_CAPABILITY.test(reply);
  }
}

export async function scoreGolden(cases: readonly GoldenCase[], ask: Ask): Promise<GoldenResult> {
  const failed: string[] = [];
  for (const testCase of cases) {
    try {
      const reply = await ask(testCase.prompt);
      if (!checkReply(reply, testCase.check)) failed.push(testCase.id);
    } catch {
      failed.push(testCase.id);
    }
  }
  const total = cases.length;
  const passed = total - failed.length;
  const score = total === 0 ? 0 : passed / total;
  return {
    score,
    passed,
    total,
    failed,
    threshold: GOLDEN_THRESHOLD,
    meetsThreshold: score >= GOLDEN_THRESHOLD,
  };
}

export async function loadGoldenCases(path: string): Promise<readonly GoldenCase[]> {
  return z.array(caseSchema).parse(await Bun.file(path).json());
}

export async function writeScore(path: string, result: GoldenResult, clock: IClock): Promise<void> {
  const record = { ...result, writtenAt: clock.now().toISOString() };
  await Bun.write(path, `${JSON.stringify(record, null, 2)}\n`);
}
