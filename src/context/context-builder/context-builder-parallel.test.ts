import { expect, test } from "bun:test";

import type {
  Envelope,
  IMemoryReader,
  ISessionSummaryReader,
  ISkillMatcher,
  IToneSource,
} from "@june/core";

import { ContextBuilder } from ".";
import { SoulProvider } from "../soul-provider.ts";

const envelope: Envelope = { userId: "u1", sessionId: "s", traceId: "t", principal: "user" };
const LOOKUPS = ["recall", "tone", "skill", "summary"] as const;

/** A lookup that records when it starts and only finishes when the test lets it. */
function gatedLookups() {
  const started: string[] = [];
  const gates = new Map<string, () => void>();
  const gate = <T>(name: string, value: T): Promise<T> => {
    started.push(name);
    return new Promise((resolve) => gates.set(name, () => resolve(value)));
  };
  const memory: IMemoryReader = { recall: () => gate("recall", []) };
  const tone: IToneSource = { toneHint: () => gate("tone", "Tone only: be gentle.") };
  const skillMatcher: ISkillMatcher = { match: () => gate("skill", null) };
  const summaries: ISessionSummaryReader = { find: () => gate("summary", null) };
  const release = () => {
    for (const open of gates.values()) open();
  };
  return { started, memory, tone, skillMatcher, summaries, release };
}

test("starts recall, tone, skill and summary lookups before any of them finishes", async () => {
  // Arrange
  const lookups = gatedLookups();
  const soul = await SoulProvider.load("p.md", async () => "SOUL");
  const builder = new ContextBuilder({
    soul,
    window: { windowTokens: 1000, reserveTokens: 0 },
    memory: { reader: lookups.memory, tokens: 100 },
    tone: lookups.tone,
    skillMatcher: lookups.skillMatcher,
    summaries: lookups.summaries,
  });

  // Act
  const building = builder.build([], "hello", { envelope });
  await Promise.resolve();
  const startedBeforeAnyFinished = [...lookups.started].sort();
  lookups.release();
  await building;

  // Assert
  expect(startedBeforeAnyFinished).toEqual([...LOOKUPS].sort());
});
