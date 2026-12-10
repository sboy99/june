import type { SkillFiles } from "@june/core";
import { z } from "zod";

/** A draft with fewer tests than this is aborted (spec decision 7). */
export const MIN_SKILL_TESTS = 2;
const MAX_SKILL_TESTS = 5;
const MAX_STEPS = 20;

/** The model's output failed validation; the message never echoes model text. */
export class SkillDraftInvalid extends Error {
  constructor(readonly reason: string) {
    super(`Skill draft invalid: ${reason}`);
    this.name = "SkillDraftInvalid";
  }
}

const assertion = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("file_exists"), path: z.string().min(1) }),
  z.object({ kind: z.literal("file_contains"), path: z.string().min(1), text: z.string() }),
  z.object({ kind: z.literal("output_contains"), text: z.string().min(1) }),
]);

/** One deterministic test: a task prompt, a seeded workspace and assertions on files or output. */
export const skillTestSchema = z.object({
  name: z.string().min(1),
  prompt: z.string().min(1),
  workspace: z.record(z.string(), z.string()),
  assertions: z.array(assertion).min(1),
});

const skillSchema = z.object({
  /** One safe path segment, since it names the Skill's directory. */
  name: z.string().regex(/^[a-z0-9][a-z0-9-]{0,47}$/),
  description: z.string().trim().min(1).max(300),
  toolCeiling: z.array(z.string().min(1)),
  steps: z.array(z.string().trim().min(1)).min(1).max(MAX_STEPS),
  tests: z.array(skillTestSchema).max(MAX_SKILL_TESTS),
});

const outputSchema = z.object({ skill: skillSchema.nullable() });

export type SkillDraft = z.infer<typeof skillSchema>;
export type SkillDraftTest = z.infer<typeof skillTestSchema>;

const FENCE = /^```(?:json)?\s*([\s\S]*?)\s*```$/;

/** Parses the model's reply: a draft, or null when it sees no reusable procedure. Anything else throws `SkillDraftInvalid`. */
export function parseSkillDraft(text: string): SkillDraft | null {
  const trimmed = text.trim();
  let json: unknown;
  try {
    json = JSON.parse(FENCE.exec(trimmed)?.[1] ?? trimmed);
  } catch {
    throw new SkillDraftInvalid("not JSON");
  }
  const result = outputSchema.safeParse(json);
  if (!result.success) {
    const where = [...new Set(result.error.issues.map((i) => i.path.join(".") || "root"))].join(
      ", ",
    );
    throw new SkillDraftInvalid(`schema mismatch at ${where}`);
  }
  return result.data.skill;
}

/** `SKILL.md` and `tests/<n>.json`, the files of one Version. */
export function draftFiles(draft: SkillDraft): SkillFiles {
  const skillMd = [
    "---",
    `name: ${draft.name}`,
    `description: ${draft.description.replace(/\s+/g, " ")}`,
    `tool_ceiling: ${JSON.stringify(draft.toolCeiling)}`,
    "---",
    "",
    ...draft.steps.map((step, i) => `${i + 1}. ${step.replace(/\s+/g, " ")}`),
    "",
  ].join("\n");
  const tests = Object.fromEntries(
    draft.tests.map((t, i) => [`tests/${i + 1}.json`, JSON.stringify(t)]),
  );
  return { "SKILL.md": skillMd, ...tests };
}
