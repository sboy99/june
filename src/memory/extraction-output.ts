import { z } from "zod";

/** Most operations one Turn may produce. */
export const MAX_EXTRACT_OPERATIONS = 5;

/** The model's output failed validation; the message never echoes model text. */
export class ExtractionOutputInvalid extends Error {
  constructor(reason: string) {
    super(`Extraction output invalid: ${reason}`);
    this.name = "ExtractionOutputInvalid";
  }
}

const unit = z.number().min(0).max(1);
const DEFAULT_CONFIDENCE = 0.8;

const memoryFields = {
  content: z.string().trim().min(1),
  importance: unit,
  confidence: unit.default(DEFAULT_CONFIDENCE),
  expiresInDays: z.number().int().positive().optional(),
};

const addOp = z.object({
  op: z.literal("add"),
  kind: z.enum(["semantic", "episodic"]),
  ...memoryFields,
});
/** Episodic memories are only added, so a Supersede is always Semantic. */
const supersedeOp = z.object({
  op: z.literal("supersede"),
  ref: z.string(),
  kind: z.literal("semantic"),
  ...memoryFields,
});
const forgetOp = z.object({ op: z.literal("forget"), ref: z.string() });

const outputSchema = z
  .object({
    operations: z
      .array(z.discriminatedUnion("op", [addOp, supersedeOp, forgetOp]))
      .max(MAX_EXTRACT_OPERATIONS),
  })
  .refine(
    ({ operations }) =>
      operations.filter((o) => o.op === "add" && o.kind === "episodic").length <= 1,
    {
      message: "at most one episodic memory per Turn",
    },
  );

export type ExtractedOperation = z.infer<typeof outputSchema>["operations"][number];

const FENCE = /^```(?:json)?\s*([\s\S]*?)\s*```$/;

/** Parses and validates the model's reply; throws `ExtractionOutputInvalid` for anything else. */
export function parseExtraction(text: string): readonly ExtractedOperation[] {
  const trimmed = text.trim();
  let json: unknown;
  try {
    json = JSON.parse(FENCE.exec(trimmed)?.[1] ?? trimmed);
  } catch {
    throw new ExtractionOutputInvalid("not JSON");
  }
  const result = outputSchema.safeParse(json);
  if (!result.success) {
    const where = [...new Set(result.error.issues.map((i) => i.path.join(".") || "root"))].join(
      ", ",
    );
    throw new ExtractionOutputInvalid(`schema mismatch at ${where}`);
  }
  return result.data.operations;
}
