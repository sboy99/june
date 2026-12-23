/** The prototype's decision logic: what June does with a message. */

export interface PlannedTool {
  readonly tool: string;
  readonly args: Readonly<Record<string, unknown>>;
  readonly output: string;
  readonly durationMs: number;
}

export interface Plan {
  readonly tools: readonly PlannedTool[];
  readonly reply: string;
  readonly warn?: string;
}

type Random = () => number;
/** Null when the message is not the command's. */
type Command = (text: string, random: Random) => Plan | null;

export const TOOL_NAMES: readonly string[] = ["memory.recall", "noise.count", "route.plan"];

const countNoise: Command = (text, random) => {
  if (!/\b(noise|count|threat|choir|weepers?|crowned|danger)\b/.test(text)) return null;
  const choir = 20 + Math.floor(random() * 20);
  const weepers = Math.floor(random() * 7);
  const near = weepers > 3;
  return {
    tools: [
      {
        tool: "noise.count",
        args: { radius: "400m" },
        output: `{ choir: ${choir}, weepers: ${weepers}, crowned: 0 }`,
        durationMs: 800,
      },
    ],
    reply: `Counted. Choir ${choir}, ${choir > 30 ? "packed tight and swaying" : "loose, still rooted"}. Weepers ${weepers}${near ? ", close enough to smell" : ", far off"}. No Crowned.\n\n${near ? "We wait. Ten minutes, no talking." : "We can move."}`,
    ...(near ? { warn: `Weepers ${weepers}, downwind. Keep still.` } : {}),
  };
};

const planRoute: Command = (text, random) => {
  if (!/\b(route|get to|go to|way to|walk|head to|path)\b/.test(text)) return null;
  const named = text.match(/\b(?:to|towards?)\s+(?:the\s+)?([a-z][a-z ]{2,30})/)?.[1];
  const dest = named?.trim() ?? "gate";
  const km = (1 + random() * 3).toFixed(1);
  return {
    tools: [
      {
        tool: "memory.recall",
        args: { query: "routes, threats" },
        output: "routes, threats",
        durationMs: 200,
      },
      {
        tool: "route.plan",
        args: { to: dest, avoid: ["choir", "weepers"] },
        output: `{ km: ${km}, via: "rail cut" }`,
        durationMs: 1200,
      },
    ],
    reply: `The ${dest}. ${km} km by the rail cut. Not the main road, the Choir sits on it after dark.\n\nAbout ${Math.round(Number(km) * 35)} minutes at a slow walk. We leave when you're ready, not before.`,
  };
};

const help: Command = (text) =>
  /\b(help|what can you do|who are you)\b/.test(text)
    ? {
        tools: [],
        reply:
          "I plan routes, count the noise, remember what matters and forget what you tell me to. I run jobs on a schedule while you sleep. I ask before anything I can't undo.\n\nThat's it. I don't do pep talks.",
      }
    : null;

const SMALL_TALK = [
  "Heard. Nothing in what I know says otherwise. Keep moving, keep quiet.",
  "Copy. If it changes, I'll say so. If I say nothing, nothing changed.",
  "Fine. Short version: stay off the main roads after dusk, and drink before you're thirsty.",
  "Noted. I'd rather know than guess. Ask me something I can check.",
] as const;

/** First match wins. */
const COMMANDS: readonly Command[] = [countNoise, planRoute, help];

export function decide(message: string, random: Random): Plan {
  const text = message.toLowerCase();
  for (const command of COMMANDS) {
    const plan = command(text, random);
    if (plan) return plan;
  }
  const reply = SMALL_TALK[Math.floor(random() * SMALL_TALK.length)] ?? SMALL_TALK[0];
  return { tools: [], reply };
}
