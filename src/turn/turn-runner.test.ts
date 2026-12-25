import { expect, test } from "bun:test";

import { type ITraceSpan, SKILL_TOOLS } from "@june/core";

import { delta, done, envelope, fakeTurn, policy, toolCall, toolResult } from "./test-fakes.ts";
import type { SelectedTools } from "./types.ts";

test("denied input is rejected and nothing is stored", async () => {
  const turn = fakeTurn({ gates: { input: async () => ({ action: "deny", message: "too big" }) } });

  const admission = await turn.runner.admit("hi", envelope, {} as ITraceSpan);

  expect(admission).toEqual({ action: "deny", message: "too big" });
  expect(turn.messages).toEqual([]);
});

test("gives the Turn id and offered tools before the first Loop event, then the reply", async () => {
  const turn = fakeTurn({ script: [delta("Hel"), delta("lo"), done] });

  const { events, report } = await turn.run("hi");

  expect(events).toEqual([
    { type: "turn_started", turnId: "m1", tools: [] },
    delta("Hel"),
    delta("lo"),
    done,
  ]);
  expect(turn.messages.map((m) => [m.content, m.traceId])).toEqual([["hi", "t1"]]);
  expect(report).toMatchObject({
    userMessage: turn.messages[0]!,
    content: "Hello",
    stopReason: "budget_steps",
    nextHistoryBudget: 100,
    completed: true,
  });
});

const skill = { name: "tidy", version: 2, toolCeiling: ["files.read"], similarity: 0.9 };

test("a matched Skill narrows the Grant, picks the Skill's tools and is recorded", async () => {
  const turn = fakeTurn({ context: { skill }, script: [done] });

  await turn.run();

  expect(turn.loopRuns[0]!.policy.grant).toEqual([{ tool: "files.read", verdict: "allow" }]);
  expect(turn.loopRuns[0]!.selection).toEqual(SKILL_TOOLS);
  expect(turn.injections).toMatchObject([
    { userId: "local", turnId: "m1", traceId: "t1", skillName: "tidy", version: 2 },
  ]);
});

test("without a Skill the Policy and the selection are left alone", async () => {
  const turn = fakeTurn({ script: [done] });

  await turn.run();

  expect(turn.loopRuns).toEqual([{ policy, selection: undefined }]);
  expect(turn.injections).toEqual([]);
});

test("tools the context build selected are offered as they are, not narrowed again", async () => {
  const selected = { ...policy, grant: [{ tool: "shell", verdict: "allow" }] } as const;
  const specs = [{ name: "shell" }] as unknown as SelectedTools["specs"];
  const turn = fakeTurn({
    context: { skill, tools: { policy: selected, selection: SKILL_TOOLS, specs } },
    script: [done],
  });

  const { events } = await turn.run();

  expect(events[0]).toMatchObject({ type: "turn_started", tools: specs });
  expect(turn.loopRuns).toEqual([{ policy: selected, selection: SKILL_TOOLS }]);
});

test("Tool calls and their outcomes are stored under the Turn", async () => {
  const turn = fakeTurn({ script: [toolCall("c1"), toolResult("c1"), done] });

  await turn.run();

  expect(turn.calls).toMatchObject([
    { id: "row-c1", messageId: "m1", parentToolCallId: null, ok: true, costUsd: 0.5 },
  ]);
});

test("reports what Gate 1 redacted from the input and Gate 4 from the reply", async () => {
  const turn = fakeTurn({
    gates: {
      input: async () => ({
        action: "allow",
        text: "[REDACTED:email]",
        redactions: [{ kind: "email", count: 1 }],
      }),
      reply: async function* (stream, _envelope, reply) {
        reply.onRedactions([{ kind: "openai_key", count: 1 }]);
        reply.onRedactions([{ kind: "openai_key", count: 2 }]);
        for await (const event of stream)
          yield event.type === "delta" ? { ...event, text: event.text.toUpperCase() } : event;
      },
    },
    script: [delta("abc"), done],
  });

  const { admission, events, report } = await turn.run("me@example.com");

  expect(admission).toMatchObject({ input: { redactions: [{ kind: "email", count: 1 }] } });
  expect(turn.messages[0]).toMatchObject({
    content: "[REDACTED:email]",
    redactions: [{ kind: "email", count: 1 }],
  });
  expect(events[1]).toEqual(delta("ABC"));
  expect(report.content).toBe("ABC");
  expect(report.redactions).toEqual([{ kind: "openai_key", count: 3 }]);
});

test("after an abort a running Tool's outcome is kept and nothing else is recorded or sent", async () => {
  const abort = new AbortController();
  const turn = fakeTurn({
    signal: abort.signal,
    script: [
      delta("par"),
      toolCall("c1"),
      () => abort.abort(),
      toolResult("c1"),
      toolCall("c2"),
      delta("tial"),
      done,
    ],
  });

  const { events, report } = await turn.run();

  expect(events.map((event) => event.type)).toEqual([
    "turn_started",
    "delta",
    "tool_call",
    "tool_result",
  ]);
  expect(turn.calls).toMatchObject([{ id: "row-c1", ok: true }]);
  expect(report).toMatchObject({
    content: "par",
    stopReason: "end",
    completed: false,
  });
});

test("a failing Loop surfaces its error and what is stored stays", async () => {
  const boom = new Error("model down");
  const turn = fakeTurn({
    script: [
      delta("par"),
      toolCall("c1"),
      () => {
        throw boom;
      },
    ],
  });

  const { failure, report } = await turn.run();

  expect(failure).toBe(boom);
  expect(turn.messages).toHaveLength(1);
  expect(turn.calls).toHaveLength(1);
  expect(report).toMatchObject({
    userMessage: turn.messages[0]!,
    content: "par",
    completed: false,
  });
});

test("a denied Tool call is counted even when storing it fails", async () => {
  const boom = new Error("db busy");
  const turn = fakeTurn({ failInsert: boom, script: [toolCall("c1", "deny"), done] });

  const { events, failure, report } = await turn.run();

  expect(failure).toBe(boom);
  expect(events.map((event) => event.type)).toEqual(["turn_started"]);
  expect(report.deniedCountsByTool).toEqual(new Map([["files.read", 1]]));
});
