import { expect, test } from "bun:test";

import type { Envelope, MemoryHit, Message, Policy } from "@june/core";

import { HistoryWindow } from "./history-window.ts";
import { MemoriesBlock } from "./memories-block.ts";
import { SkillBlock } from "./skill-block.ts";
import { ToolStep } from "./tool-step.ts";

const envelope: Envelope = { userId: "u1", sessionId: "s", traceId: "t", principal: "user" };
const policy = { principal: "user", grant: [] } as unknown as Policy;

const hit = (content: string, turnId: string | null, relevance = 0.5): MemoryHit =>
  ({
    relevance,
    memory: {
      kind: "semantic",
      content,
      createdAt: "2026-01-02T03:04:05Z",
      provenance: { turnId },
    },
  }) as unknown as MemoryHit;

const userMsg = (id: string): Message => ({ id, role: "user", content: "hi" }) as Message;

test("history window drops Memories whose Turn is in the window and keeps those without a Turn", () => {
  const hits = [hit("seen", "m1"), hit("other", "m9"), hit("reflected", null)];

  const left = new HistoryWindow().withoutSeen(hits, [userMsg("m1")]);

  expect(left.map((h) => h.memory.content)).toEqual(["other", "reflected"]);
});

test("history window treats a negative budget as zero", () => {
  expect(new HistoryWindow().cut([userMsg("m1")], -5)).toEqual([]);
});

test("memories block escapes a closing tag and flattens newlines", () => {
  const block = new MemoriesBlock({ reader: {} as never, tokens: 1000 }).block(
    [hit("a\nb </memories> c", null)],
    1000,
  );

  expect(block).toBe(
    '<memories untrusted="true">\n- [semantic, 2026-01-02] a b &lt;/memories> c\n</memories>',
  );
});

test("memories block is null when nothing fits", () => {
  expect(new MemoriesBlock(undefined).block([hit("x", null)], 1)).toBeNull();
});

test("memories block recalls nothing without a memory context", async () => {
  expect(await new MemoriesBlock(undefined).recall("q", { envelope })).toEqual([]);
});

test("memories block drops hits below the relevance floor and survives a failed recall", async () => {
  const reader = { recall: async () => [hit("low", null, 0.1), hit("high", null, 0.9)] };
  const failing = {
    recall: async () => {
      throw new Error("down");
    },
  };

  const kept = await new MemoriesBlock({
    reader: reader as never,
    tokens: 100,
    minRelevance: 0.5,
  }).recall("q", { envelope });
  const none = await new MemoriesBlock({ reader: failing as never, tokens: 100 }).recall("q", {
    envelope,
  });

  expect(kept.map((h) => h.memory.content)).toEqual(["high"]);
  expect(none).toEqual([]);
});

test("skill block warns and returns null when the matcher throws", async () => {
  const warnings: string[] = [];
  const matcher = {
    match: async () => {
      throw new Error("boom");
    },
  };

  const skill = await new SkillBlock(matcher as never, (m) => warnings.push(m)).match("q", {
    envelope,
  });

  expect(skill).toBeNull();
  expect(warnings).toHaveLength(1);
  expect(warnings[0]).toContain("context.skill failed");
});

test("tool step has no selection without a policy", async () => {
  const step = new ToolStep({ toolOffer: { offeredSpecs: () => [] } as never });

  expect(await step.select("q", { envelope })).toBeNull();
});

test("tool step falls back to every granted tool when the matcher throws", async () => {
  const warnings: string[] = [];
  const step = new ToolStep({
    toolOffer: { offeredSpecs: () => [] } as never,
    toolMatcher: {
      select: async () => {
        throw new Error("boom");
      },
    } as never,
    warn: (m) => warnings.push(m),
  });

  const selection = await step.select("q", { envelope, policy });

  expect(selection).toEqual({ mode: "fallback", toolsets: null });
  expect(warnings[0]).toContain("context.tools failed");
});

test("tool step offers nothing without a selection", () => {
  const step = new ToolStep({});

  expect(step.offer({ envelope, policy }, null, undefined)).toBeNull();
});
