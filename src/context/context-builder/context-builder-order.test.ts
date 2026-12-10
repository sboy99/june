import { expect, test } from "bun:test";

import type {
  Envelope,
  IEmbedder,
  IMemoryReader,
  ISessionSummaryReader,
  IToneSource,
  Message,
  ModelMessage,
} from "@june/core";

import { type SkillContext, SkillMatcher } from "../skill-matcher.ts";
import { SoulProvider } from "../soul-provider.ts";
import { ContextBuilder } from "./index.ts";

const envelope: Envelope = { userId: "u1", sessionId: "s", traceId: "t", principal: "user" };
const HINT = "Tone only: be gentle.";

const message = (role: Message["role"], content: string): Message => ({
  id: crypto.randomUUID(),
  sessionId: "s",
  userId: "u1",
  role,
  kind: "chat",
  content,
  redactions: [],
  partial: false,
  traceId: "t",
  createdAt: "2026-01-01T00:00:00.000Z",
});

const tone: IToneSource = { toneHint: async () => HINT };

const memories: IMemoryReader = {
  recall: async () => [
    {
      memory: {
        id: "m1",
        userId: "u1",
        kind: "semantic",
        content: "the user drinks green tea",
        importance: 0.5,
        confidence: 0.9,
        provenance: { source: "extraction", turnId: "turn", traceId: "t0" },
        supersededBy: null,
        createdAt: "2026-05-01T10:00:00.000Z",
        expiresAt: null,
        lastRecalledAt: null,
      },
      score: 1,
      relevance: 1,
    },
  ],
};

const summaries: ISessionSummaryReader = {
  find: async (userId, sessionId) => ({
    userId,
    sessionId,
    throughTurnId: "t0",
    content: "earlier: they said hi",
    updatedAt: "2026-01-01T00:00:00.000Z",
  }),
};

const embedder: IEmbedder = { embed: async (texts) => texts.map(() => new Float32Array([1, 0])) };

const skills: SkillContext = {
  skills: {
    listByUser: async (userId) => [
      {
        userId,
        name: "weekly-report",
        status: "active",
        activeVersion: 1,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    ],
    listVersions: async (userId, name) => [
      {
        userId,
        skillName: name,
        version: 1,
        gitSha: "a".repeat(40),
        toolCeiling: [],
        evalScore: null,
        replay: null,
        createdAt: "2026-01-01T00:00:00.000Z",
      },
    ],
  },
  files: {
    read: async () => ({
      "SKILL.md":
        "---\nname: weekly-report\ndescription: Write the weekly report\n---\n\nWrite it.\n",
    }),
  },
  embedder,
  versions: { get: async () => ({ model: "fake", dim: 2 }) },
  tokens: 400,
  threshold: 0.5,
};

/** Names each message by the block it is, so the order reads at a glance. */
function label(m: ModelMessage): string {
  if (m.role !== "system") return `${m.role}:${m.content}`;
  if (m.content === "SOUL") return "soul";
  if (m.content === HINT) return "tone";
  if (m.content.startsWith("<session_summary")) return "summary";
  if (m.content.startsWith("<skill")) return "skill";
  if (m.content.startsWith("<memories")) return "memories";
  return "system?";
}

const history = [message("user", "hi"), message("assistant", "hello")];

const combos = [false, true].flatMap((withTone) =>
  [false, true].flatMap((withSummary) =>
    [false, true].flatMap((withSkill) =>
      [false, true].map((withMemories) => ({ withTone, withSummary, withSkill, withMemories })),
    ),
  ),
);

test.each(combos)(
  "orders Soul, tone, summary, history, Skill, Memories, then the user message (%o)",
  async ({ withTone, withSummary, withSkill, withMemories }) => {
    const soul = await SoulProvider.load("p.md", async () => "SOUL");
    const builder = new ContextBuilder({
      soul,
      window: { windowTokens: 1000, reserveTokens: 0 },
      memory: withMemories ? { reader: memories, tokens: 800 } : undefined,
      tone: withTone ? tone : undefined,
      skillMatcher: withSkill ? new SkillMatcher(skills) : undefined,
      summaries: withSummary ? summaries : undefined,
    });

    const { messages } = await builder.build(history, "next", { envelope });

    expect(messages.map(label)).toEqual([
      "soul",
      ...(withTone ? ["tone"] : []),
      ...(withSummary ? ["summary"] : []),
      "user:hi",
      "assistant:hello",
      ...(withSkill ? ["skill"] : []),
      ...(withMemories ? ["memories"] : []),
      "user:next",
    ]);
  },
);
