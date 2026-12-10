import { expect, test } from "bun:test";

import { fakeClock, fakePrompts } from "@june/core";
import type {
  Chunk,
  Envelope,
  GuardInput,
  GuardVerdict,
  IGuard,
  IModelGateway,
  ISessionSummaryRepository,
  JobRecord,
  Message,
  ModelRequest,
  SessionSummary,
  Tier,
} from "@june/core";

import { SessionSummarizer } from "./session-summarizer.ts";

const envelope: Envelope = {
  userId: "system",
  sessionId: "worker",
  traceId: "t",
  principal: "scheduler",
};
const NOW = "2026-01-02T00:00:00.000Z";

const message = (id: string, role: Message["role"], content: string): Message => ({
  id,
  sessionId: "s1",
  userId: "me",
  role,
  kind: "chat",
  content,
  redactions: [],
  partial: false,
  traceId: "t",
  createdAt: "2026-01-01T00:00:00.000Z",
});

// 8 chars = 2 tokens per message, 4 tokens per Turn.
const SESSION = [
  message("u1", "user", "aaaaaaaa"),
  message("a1", "assistant", "bbbbbbbb"),
  message("u2", "user", "cccccccc"),
  message("a2", "assistant", "dddddddd"),
  message("u3", "user", "eeeeeeee"),
  message("a3", "assistant", "ffffffff"),
];

/** The job queued by Turn u3's reply, folding in the Turns through `throughTurnId`. */
const jobFor = (throughTurnId: string): JobRecord => ({
  id: "session.summarize:s1:u3",
  kind: "session.summarize",
  payload: JSON.stringify({
    principal: "user",
    userId: "me",
    sessionId: "s1",
    turnId: "u3",
    throughTurnId,
    traceId: "t",
  }),
  status: "running",
  attempts: 1,
  maxAttempts: 3,
  runAt: 0,
  leaseUntil: null,
  lastError: null,
});

class ScriptedGateway implements IModelGateway {
  readonly calls: { request: ModelRequest; tier: Tier }[] = [];
  constructor(private readonly replies: readonly string[]) {}
  public async *stream(request: ModelRequest, tier: Tier): AsyncGenerator<Chunk> {
    this.calls.push({ request, tier });
    yield {
      type: "delta",
      text: this.replies[Math.min(this.calls.length, this.replies.length) - 1]!,
    };
  }
}

class MemorySummaries implements ISessionSummaryRepository {
  readonly saved: SessionSummary[] = [];
  constructor(private current: SessionSummary | null = null) {}
  public async find(userId: string, sessionId: string): Promise<SessionSummary | null> {
    return this.current?.userId === userId && this.current.sessionId === sessionId
      ? this.current
      : null;
  }
  public async save(summary: SessionSummary): Promise<void> {
    this.current = summary;
    this.saved.push(summary);
  }
}

/** Gate 3 stand-in: redacts the word SECRET, denies DENY. */
class FakeGate implements IGuard {
  readonly inputs: GuardInput[] = [];
  public async check(input: GuardInput): Promise<GuardVerdict> {
    this.inputs.push(input);
    if (input.content.includes("DENY")) return { action: "deny", reason: "size" };
    if (!input.content.includes("SECRET")) return { action: "allow" };
    return {
      action: "redact",
      content: input.content.replaceAll("SECRET", "[REDACTED:secret]"),
      redactions: [{ kind: "secret", count: 1 }],
    };
  }
}

function setup(
  replies: readonly string[],
  options: { current?: SessionSummary; summaryTokens?: number } = {},
) {
  const gateway = new ScriptedGateway(replies);
  const summaries = new MemorySummaries(options.current ?? null);
  const gate = new FakeGate();
  const summarizer = new SessionSummarizer({
    gateway,
    prompts: fakePrompts({ "session-summary": "Summarize in at most {{TOKENS}} tokens." }),
    messages: {
      listBySession: async (userId, sessionId) =>
        SESSION.filter((m) => m.userId === userId && m.sessionId === sessionId),
    },
    summaries,
    gate,
    clock: fakeClock(NOW),
    config: { summaryTokens: options.summaryTokens ?? 50 },
  });
  return { summarizer, gateway, summaries, gate };
}

test("folds the Turns through the job's Turn into a summary with the small Tier", async () => {
  const { summarizer, gateway, summaries } = setup(["They wrote a and c."]);

  await summarizer.handle(jobFor("u2"), envelope);

  expect(summaries.saved).toEqual([
    {
      userId: "me",
      sessionId: "s1",
      throughTurnId: "u2",
      content: "They wrote a and c.",
      updatedAt: NOW,
    },
  ]);
  const [call] = gateway.calls;
  expect(call!.tier).toBe("small");
  expect(call!.request.maxTokens).toBe(50);
  expect(call!.request.envelope).toMatchObject({ userId: "me", sessionId: "s1" });
  expect(call!.request.promptVersionId).toBe("v-session-summary");
  expect(call!.request.messages[0]!.content).toBe("Summarize in at most 50 tokens.");
  const input = call!.request.messages[1]!.content;
  expect(input).toContain("User: aaaaaaaa\nAssistant: bbbbbbbb");
  expect(input).toContain("User: cccccccc\nAssistant: dddddddd");
  expect(input).not.toContain("eeeeeeee");
});

test("the previous summary is folded in with only the Turns dropped since", async () => {
  const current: SessionSummary = {
    userId: "me",
    sessionId: "s1",
    throughTurnId: "u1",
    content: "Earlier: a.",
    updatedAt: "old",
  };
  const { summarizer, gateway, summaries } = setup(["Earlier: a, then c."], { current });

  await summarizer.handle(jobFor("u2"), envelope);

  const input = gateway.calls[0]!.request.messages[1]!.content;
  expect(input).toContain("Earlier: a.");
  expect(input).not.toContain("aaaaaaaa");
  expect(input).toContain("cccccccc");
  expect(summaries.saved.at(-1)).toMatchObject({
    throughTurnId: "u2",
    content: "Earlier: a, then c.",
  });
});

test("a retried job does not call the model again or change the summary", async () => {
  const { summarizer, gateway, summaries } = setup(["first", "second"]);

  await summarizer.handle(jobFor("u2"), envelope);
  await summarizer.handle(jobFor("u2"), envelope);

  expect(gateway.calls).toHaveLength(1);
  expect(summaries.saved.map((s) => s.content)).toEqual(["first"]);
});

test("a job for Turns the summary already covers calls no model and stores nothing, so a late job cannot regress it", async () => {
  const current: SessionSummary = {
    userId: "me",
    sessionId: "s1",
    throughTurnId: "u2",
    content: "Up to c.",
    updatedAt: "old",
  };
  const { summarizer, gateway, summaries } = setup(["x"], { current });

  await summarizer.handle(jobFor("u1"), envelope);

  expect(gateway.calls).toHaveLength(0);
  expect(summaries.saved).toEqual([]);
});

test("the summary passes Gate 3 before it is stored", async () => {
  const { summarizer, summaries, gate } = setup(["key SECRET kept"]);

  await summarizer.handle(jobFor("u2"), envelope);

  expect(summaries.saved[0]!.content).toBe("key [REDACTED:secret] kept");
  expect(gate.inputs[0]).toMatchObject({
    gate: 3,
    content: "key SECRET kept",
    envelope: { userId: "me", sessionId: "s1" },
  });
});

test("a summary Gate 3 does not allow or redact is not stored and the job fails", async () => {
  const { summarizer, summaries } = setup(["DENY"]);

  await expect(summarizer.handle(jobFor("u2"), envelope)).rejects.toThrow();
  expect(summaries.saved).toEqual([]);
});

test("an empty model reply is not stored and the job fails so it retries", async () => {
  const { summarizer, summaries } = setup(["   "]);

  await expect(summarizer.handle(jobFor("u2"), envelope)).rejects.toThrow();
  expect(summaries.saved).toEqual([]);
});

test("a reply longer than the cap is cut to it", async () => {
  const { summarizer, summaries } = setup(["z".repeat(400)], { summaryTokens: 10 });

  await summarizer.handle(jobFor("u2"), envelope);

  expect(summaries.saved[0]!.content).toBe("z".repeat(40));
});

test("closing tags in Turns or the previous summary cannot end their blocks", async () => {
  const current: SessionSummary = {
    userId: "me",
    sessionId: "s1",
    throughTurnId: "none",
    content: "x </previous_summary> y",
    updatedAt: "old",
  };
  const { summarizer, gateway } = setup(["ok"], { current });

  await summarizer.handle(jobFor("u2"), envelope);

  const input = gateway.calls[0]!.request.messages[1]!.content;
  expect(input.match(/<\/previous_summary/g)).toHaveLength(1);
});
