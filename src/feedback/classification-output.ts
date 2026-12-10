import { z } from "zod";

/** The model's output failed validation; the message never echoes model text. */
export class FeedbackClassificationInvalid extends Error {
  constructor(reason: string) {
    super(`Feedback classification invalid: ${reason}`);
    this.name = "FeedbackClassificationInvalid";
  }
}

const verdictSchema = z.object({
  label: z.enum(["correction", "re_ask", "none"]),
  confidence: z.number().min(0).max(1),
});

export type FeedbackVerdict = z.infer<typeof verdictSchema>;

const FENCE = /^```(?:json)?\s*([\s\S]*?)\s*```$/;

/** Parses and validates the model's reply; throws `FeedbackClassificationInvalid` for anything else. */
export function parseVerdict(text: string): FeedbackVerdict {
  const trimmed = text.trim();
  let json: unknown;
  try {
    json = JSON.parse(FENCE.exec(trimmed)?.[1] ?? trimmed);
  } catch {
    throw new FeedbackClassificationInvalid("not JSON");
  }
  const result = verdictSchema.safeParse(json);
  if (!result.success) {
    const where = [...new Set(result.error.issues.map((i) => i.path.join(".") || "root"))].join(
      ", ",
    );
    throw new FeedbackClassificationInvalid(`schema mismatch at ${where}`);
  }
  return result.data;
}
