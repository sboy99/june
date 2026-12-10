import { estimateTokens } from "@june/core";
import type { Affect } from "@june/core";

const MOOD_THRESHOLD = 0.3;
const HIGH_LEVEL = 0.7;
const LOW_LEVEL = 0.3;

const MOOD = {
  low: "Be extra gentle and patient.",
  high: "Be warm and upbeat.",
  steady: "Keep a steady, friendly tone.",
} as const;
const RELATION = {
  wary: "Be careful and precise, and say when you are unsure.",
  close: "You know this user well; be relaxed and familiar.",
  plain: "",
} as const;

function moodPhrase(mood: number): string {
  if (mood <= -MOOD_THRESHOLD) return MOOD.low;
  if (mood >= MOOD_THRESHOLD) return MOOD.high;
  return MOOD.steady;
}

function relationPhrase(affect: Affect): string {
  if (affect.trust <= LOW_LEVEL) return RELATION.wary;
  if (affect.rapport >= HIGH_LEVEL && affect.trust >= HIGH_LEVEL) return RELATION.close;
  return RELATION.plain;
}

const hintText = (mood: string, relation: string): string =>
  `Tone only: ${[mood, relation].filter((p) => p !== "").join(" ")} This changes how you sound, not what you do.`;

/** The longest hint `toneHintFor` can return, in estimated tokens; the context budgets the next Turn by it. */
export const MAX_TONE_HINT_TOKENS = Math.max(
  ...Object.values(MOOD).flatMap((mood) =>
    Object.values(RELATION).map((relation) => estimateTokens(hintText(mood, relation))),
  ),
);

/**
 * One short tone hint, no numbers. Null for a user with no Affect. It says how to sound, never what
 * to do: it is not an input to Gate 2, Policy, tool choice or budgets.
 */
export function toneHintFor(affect: Affect | null): string | null {
  if (!affect) return null;
  return hintText(moodPhrase(affect.mood), relationPhrase(affect));
}
