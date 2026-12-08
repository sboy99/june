import type { Affect } from "@june/core";

const MOOD_THRESHOLD = 0.3;
const HIGH_LEVEL = 0.7;
const LOW_LEVEL = 0.3;

function moodPhrase(mood: number): string {
  if (mood <= -MOOD_THRESHOLD) return "Be extra gentle and patient.";
  if (mood >= MOOD_THRESHOLD) return "Be warm and upbeat.";
  return "Keep a steady, friendly tone.";
}

function relationPhrase(affect: Affect): string {
  if (affect.trust <= LOW_LEVEL) return "Be careful and precise, and say when you are unsure.";
  if (affect.rapport >= HIGH_LEVEL && affect.trust >= HIGH_LEVEL) return "You know this user well; be relaxed and familiar.";
  return "";
}

/**
 * One short tone hint, no numbers. Null for a user with no Affect. It says how to sound, never what
 * to do: it is not an input to Gate 2, Policy, tool choice or budgets.
 */
export function toneHintFor(affect: Affect | null): string | null {
  if (!affect) return null;
  const parts = [moodPhrase(affect.mood), relationPhrase(affect)].filter((p) => p !== "");
  return `Tone only: ${parts.join(" ")} This changes how you sound, not what you do.`;
}
