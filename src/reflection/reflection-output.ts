import { z } from "zod";

/** Most facts, Lessons per Reflection. */
export const MAX_REFLECTION_FACTS = 5;
export const MAX_REFLECTION_LESSONS = 3;
export const MAX_REFLECTION_CORRECTIONS = 5;
const DEFAULT_CONFIDENCE = 0.8;

/** The model's output failed validation; the message never echoes model text. */
export class ReflectionOutputInvalid extends Error {
  constructor(reason: string) {
    super(`Reflection output invalid: ${reason}`);
    this.name = "ReflectionOutputInvalid";
  }
}

const unit = z.number().min(0).max(1);

const proposal = z.object({
  content: z.string().trim().min(1),
  importance: unit,
  confidence: unit.default(DEFAULT_CONFIDENCE),
  /** Refs `t1`, `t2`, ... of the Turns that support it; at least one (Gate 3 rejects none). */
  supportingTurns: z.array(z.string()).min(1),
});

/** A proposal that replaces the existing Memory `target` (`m1`, `m2`, ... as shown to the model). */
const correction = proposal.extend({ target: z.string().min(1) });

const outputSchema = z.object({
  facts: z.array(proposal).max(MAX_REFLECTION_FACTS).default([]),
  lessons: z.array(proposal).max(MAX_REFLECTION_LESSONS).default([]),
  userModel: proposal.nullable().default(null),
  corrections: z.array(correction).max(MAX_REFLECTION_CORRECTIONS).default([]),
});

export type ReflectionProposal = z.infer<typeof proposal>;
export type ReflectionCorrection = z.infer<typeof correction>;
export type ReflectionOutput = z.infer<typeof outputSchema>;

const FENCE = /^```(?:json)?\s*([\s\S]*?)\s*```$/;

/** Parses and validates the model's reply; throws `ReflectionOutputInvalid` for anything else. */
export function parseReflection(text: string): ReflectionOutput {
  const trimmed = text.trim();
  let json: unknown;
  try {
    json = JSON.parse(FENCE.exec(trimmed)?.[1] ?? trimmed);
  } catch {
    throw new ReflectionOutputInvalid("not JSON");
  }
  const result = outputSchema.safeParse(json);
  if (!result.success) {
    const where = [...new Set(result.error.issues.map((i) => i.path.join(".") || "root"))].join(
      ", ",
    );
    throw new ReflectionOutputInvalid(`schema mismatch at ${where}`);
  }
  return result.data;
}
