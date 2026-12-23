/** What the prototype's simulated job does when a Schedule fires. */

interface FireOutcome {
  /** Why the Run failed; null when it succeeded. */
  readonly error: string | null;
  /** What is posted in the thread. */
  readonly message: string;
}

const DELETES = /delete|wipe|clear|remove/;
const NAME_WORDS = 3;

const pick = <Item>(items: readonly [Item, ...Item[]], random: () => number): Item =>
  items[Math.floor(random() * items.length)] ?? items[0];

/** A Schedule has no name in `contracts`, so its first words stand for one. */
export const nameOf = (prompt: string): string =>
  prompt
    .replace(/[.!?]+$/, "")
    .split(/\s+/)
    .slice(0, NAME_WORDS)
    .join(" ")
    .replace(/^\w/, (first) => first.toUpperCase());

function wind(random: () => number): string {
  const from = pick(["NE", "N", "E", "NW"], random);
  const strength = pick(["steady", "light", "gusting"], random);
  const scent =
    from === "NE"
      ? "toward the overpass. Stay low on the drainage line"
      : "away from us. Good time to move";
  return `Wind from ${from}, ${strength}. Scent carries ${scent}.`;
}

function report(prompt: string, random: () => number): string {
  const text = prompt.toLowerCase();
  if (/wind|scent/.test(text)) return wind(random);
  if (/radio|signal|voice/.test(text)) {
    return "Static on 104.7. A voice on 98.1, two words, then nothing. Logged it.";
  }
  if (/memor/.test(text)) return "Compacted the memories. Nothing expired. Nothing merged.";
  if (/dusk|gate/.test(text)) return "At Mara's pace we make the gate with time to spare.";
  return `Done: ${prompt.replace(/\.$/, "")}. Nothing worth waking you for.`;
}

/** `attempt` counts this Schedule's firings from 1: the radio scan fails on the odd ones. */
export function fireOutcome(prompt: string, attempt: number, random: () => number): FireOutcome {
  const name = nameOf(prompt);
  const text = prompt.toLowerCase();
  const verb = text.match(DELETES)?.[0];
  if (verb) {
    return {
      error: "Wanted to delete; asks are denied when unattended.",
      message: `Scheduled "${name}" wanted to ${verb} something. Nobody was here to ask, so it was denied. Ask me in chat.`,
    };
  }
  if (/radio|signal|voice/.test(text) && attempt % 2 === 1) {
    return {
      error: "No signal on 104.7.",
      message: `${name} failed. radio.scan found no signal on 104.7.`,
    };
  }
  return { error: null, message: `Scheduled · ${name}\n\n${report(prompt, random)}` };
}
