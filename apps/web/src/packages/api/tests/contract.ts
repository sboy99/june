import {
  approvalIdSchema,
  callIdSchema,
  memoryIdSchema,
  sessionIdSchema,
  traceIdSchema,
} from "@june/contracts/ids";
import type { Memory, MemoryCreateRequest } from "@june/contracts/memory";
import type { StreamEvent } from "@june/contracts/stream";
import { MAX_PAGE_SIZE } from "@june/contracts/threads";
import { expect, test, vi } from "vitest";
import type { JuneClient } from "../client.ts";
import { describePrivateTextContract } from "./private-text-contract.ts";
import { describeSchedulesContract } from "./schedules-contract.ts";
import { APPROVED_TURN, DENIED_TURN, REFUSED_TURN, TOOL_TURN } from "./tool-turns.ts";

async function collect(events: AsyncIterable<StreamEvent>) {
  const all: StreamEvent[] = [];
  for await (const event of events) all.push(event);
  return all;
}

const textOf = (events: readonly StreamEvent[]) =>
  events.map((e) => (e.type === "delta" ? e.text : "")).join("");

/** A new thread with one finished Turn. */
async function turn(client: JuneClient, text: string) {
  const { sessionId } = await client.threads.create();
  await client.messages.send(sessionId, { text });
  return { sessionId, events: await collect(client.stream(sessionId)) };
}

const unknown = sessionIdSchema.parse("no-such-thread");

/**
 * What both adapters promise for threads, messages and memory. It assumes what the server's offline
 * model and the fake share, a plain reply to "help", and the Turns of `tool-turns.ts`, which both
 * are scripted with.
 */
export function describeContract(client: () => JuneClient): void {
  test("lists a new thread first, titled Untitled and without messages", async () => {
    const { sessionId } = await client().threads.create();

    const [top] = (await client().threads.list({ limit: 1 })).items;

    expect(top).toMatchObject({ id: sessionId, title: "Untitled" });
    expect(await client().messages.list(sessionId)).toEqual({ items: [], nextCursor: null });
  });

  test("streams a Turn from meta through the reply to done", async () => {
    const { sessionId, events } = await turn(client(), "help");

    expect(events[0]).toMatchObject({ type: "meta", sessionId });
    expect(events.at(-1)).toMatchObject({ type: "done", partial: false });
    expect(events.at(-1)).not.toHaveProperty("replayed");
    expect(textOf(events)).not.toBe("");
  });

  test("attaches to the latest Turn of a thread from its start", async () => {
    const { sessionId, events } = await turn(client(), "help");

    const again = await collect(client().attach(sessionId));

    expect(again.map((event) => event.type)).toEqual(events.map((event) => event.type));
  });

  test("stores both sides of a Turn, newest first, and titles the thread", async () => {
    const { sessionId, events } = await turn(client(), "help");

    const [reply, asked] = (await client().messages.list(sessionId)).items;
    const [top] = (await client().threads.list({ limit: 1 })).items;

    expect(asked).toMatchObject({ role: "user", content: "help", toolCalls: [] });
    expect(reply).toMatchObject({ role: "assistant", content: textOf(events), partial: false });
    expect(top).toMatchObject({ id: sessionId, title: "help" });
  });

  test("pages messages until the cursor is null", async () => {
    const { sessionId } = await turn(client(), "help");

    const first = await client().messages.list(sessionId, { limit: 1 });
    const rest = await client().messages.list(sessionId, {
      limit: 1,
      cursor: first.nextCursor ?? "",
    });

    expect([...first.items, ...rest.items].map((m) => m.role)).toEqual(["assistant", "user"]);
    expect(rest.nextCursor).toBeNull();
  });

  test("pages a thread longer than one page, newest first, with nothing lost", async () => {
    const { sessionId } = await client().threads.create();
    // Two messages a Turn: a few more than the largest page holds.
    const turns = MAX_PAGE_SIZE / 2 + 2;
    for (let n = 1; n <= turns; n++) {
      await client().messages.send(sessionId, { text: `help ${n}` });
      await collect(client().stream(sessionId));
    }

    const query = { limit: MAX_PAGE_SIZE };
    const first = await client().messages.list(sessionId, query);
    const rest = await client().messages.list(sessionId, {
      ...query,
      cursor: first.nextCursor ?? "",
    });

    const asked = [...first.items, ...rest.items].filter((message) => message.role === "user");
    expect(first.items).toHaveLength(MAX_PAGE_SIZE);
    expect(rest.items).toHaveLength(4);
    expect(rest.nextCursor).toBeNull();
    expect(asked.map((message) => message.content)).toEqual(
      Array.from({ length: turns }, (_, index) => `help ${turns - index}`),
    );
  }, 60_000);

  test("replays the Turn of a repeated idempotency key without storing it again", async () => {
    const { sessionId } = await client().threads.create();
    const input = { text: "help", idempotencyKey: `key-${sessionId}` };
    await client().messages.send(sessionId, input);
    const first = await collect(client().stream(sessionId));

    await client().messages.send(sessionId, input);
    const replay = await collect(client().stream(sessionId));

    expect(replay.map((e) => e.type)).toEqual(["meta", "delta", "done"]);
    expect(replay.at(-1)).toMatchObject({ replayed: true, partial: false });
    expect(textOf(replay)).toBe(textOf(first));
    expect((await client().messages.list(sessionId)).items).toHaveLength(2);
  });

  test("has nothing to cancel once a Turn has ended", async () => {
    const { sessionId } = await turn(client(), "help");

    await expect(client().cancel(sessionId)).resolves.toEqual({ cancelled: false });
  });

  test("yields nothing, without an error, for a signal already aborted", async () => {
    const { sessionId } = await client().threads.create();
    await client().messages.send(sessionId, { text: "help" });

    const seen = await collect(client().stream(sessionId, { signal: AbortSignal.abort() }));

    expect(seen).toEqual([]);
  });

  test.each(["stream", "send"] as const)(
    "ends the iteration without an error when the %s signal aborts",
    async (which) => {
      const controller = new AbortController();
      const { signal } = controller;
      const { sessionId } = await client().threads.create();
      await client().messages.send(sessionId, { text: "help" }, which === "send" ? { signal } : {});

      const seen: string[] = [];
      for await (const event of client().stream(sessionId, which === "stream" ? { signal } : {})) {
        seen.push(event.type);
        controller.abort();
      }

      expect(seen).toEqual(["meta"]);
    },
  );

  test("resolves a send whose signal is already aborted", async () => {
    const { sessionId } = await client().threads.create();

    await client().messages.send(sessionId, { text: "help" }, { signal: AbortSignal.abort() });

    expect(await collect(client().stream(sessionId))).toEqual([]);
    expect((await client().messages.list(sessionId)).items).toEqual([]);
  });

  test("runs a Turn whose stream is never read", async () => {
    const { sessionId } = await client().threads.create();

    await client().messages.send(sessionId, { text: "help" });

    await vi.waitFor(async () => {
      const { items } = await client().messages.list(sessionId);
      expect(items.map((m) => m.role)).toEqual(["assistant", "user"]);
    });
  });

  test("continues from the cursor's position when its thread has moved up", async () => {
    await client().threads.create();
    await client().threads.create();
    const first = await client().threads.list({ limit: 2 });
    const [top, atCursor] = first.items;
    if (!top || !atCursor) throw new Error("two threads expected");
    await client().messages.send(atCursor.id, { text: "help" });
    await collect(client().stream(atCursor.id));

    const next = await client().threads.list({ cursor: first.nextCursor ?? "" });

    const ids = next.items.map((thread) => thread.id);
    expect(ids).not.toContain(top.id);
    expect(ids).not.toContain(atCursor.id);
  });

  test("starts the live events with ready and ends them without an error on abort", async () => {
    const controller = new AbortController();

    const seen: string[] = [];
    for await (const event of client().events(controller.signal)) {
      seen.push(event.type);
      controller.abort();
    }

    expect(seen).toEqual(["ready"]);
  });

  test("has no asks for a new thread", async () => {
    const { sessionId } = await client().threads.create();

    await expect(client().approvals.list({ sessionId, status: "pending" })).resolves.toEqual([]);
  });

  test("rejects the answer to an ask it does not know as not_found", async () => {
    const { sessionId } = await client().threads.create();
    const none = approvalIdSchema.parse("no-such-ask");

    const answered = client().approvals.decide(none, { decision: "deny", sessionId });

    await expect(answered).rejects.toMatchObject({ kind: "not_found" });
  });

  test("rejects an unknown thread as not_found", async () => {
    const notFound = { kind: "not_found" };

    await expect(client().messages.list(unknown)).rejects.toMatchObject(notFound);
    await expect(client().messages.send(unknown, { text: "help" })).rejects.toMatchObject(notFound);
    await expect(collect(client().stream(unknown))).rejects.toMatchObject(notFound);
  });

  test("rejects an empty message and a bad page query as validation", async () => {
    const { sessionId } = await client().threads.create();
    const invalid = { kind: "validation" };

    await expect(client().messages.send(sessionId, { text: "" })).rejects.toMatchObject(invalid);
    await expect(client().threads.list({ limit: 0 })).rejects.toMatchObject(invalid);
    await expect(client().threads.list({ cursor: "nope" })).rejects.toMatchObject(invalid);
    await expect(client().messages.list(sessionId, { cursor: "nope" })).rejects.toMatchObject(
      invalid,
    );
  });

  describeToolCallContract(client);
  describeAskContract(client);
  describeTraceContract(client);
  describeMemoryContract(client);
  describeSchedulesContract(client);
  describePrivateTextContract(client);
}

function describeToolCallContract(client: () => JuneClient): void {
  test("streams and stores a Tool call that succeeds and one that fails", async () => {
    const { sessionId, events } = await turn(client(), TOOL_TURN.message);

    const [reply] = (await client().messages.list(sessionId)).items;

    const results = events.flatMap((event) =>
      event.type === "tool_result" ? [{ ok: event.ok, output: event.output }] : [],
    );
    expect(results).toEqual(TOOL_TURN.calls.map(({ ok, output }) => ({ ok, output })));
    expect(reply).toMatchObject({ role: "assistant", content: TOOL_TURN.reply });
    // Both were cleared by Gate 2, so the one that failed is not a denied one.
    expect(
      reply?.toolCalls?.map(({ tool, args, verdict, ok, output }) => ({
        tool,
        args,
        verdict,
        ok,
        output,
      })),
    ).toEqual(TOOL_TURN.calls.map(({ gate2, ...call }) => ({ ...call, verdict: gate2 })));
    const steps = await client().traces.get(traceIdOf(events));
    expect(steps.filter((step) => step.kind === "tool").map((step) => step.status)).toEqual([
      "ok",
      "fail",
    ]);
  });
}

/** A new thread's Turn, each of its asks answered with `decision` as it comes. */
async function answeredTurn(client: JuneClient, text: string, decision: "approve" | "deny") {
  const { sessionId } = await client.threads.create();
  await client.messages.send(sessionId, { text });
  const events: StreamEvent[] = [];
  for await (const event of client.stream(sessionId)) {
    events.push(event);
    if (event.type === "approval_required") {
      await client.approvals.decide(event.approvalId, { decision, sessionId });
    }
  }
  return { sessionId, events };
}

/** What a Turn says of its calls and its reply, without what each adapter numbers for itself. */
function told(events: readonly StreamEvent[]) {
  const calls = events.flatMap((event) => (event.type === "tool_call" ? [event.callId] : []));
  const call = (callId: string) => calls.indexOf(callIdSchema.parse(callId));
  const said = events.flatMap((event): object[] => {
    if (event.type === "tool_call") {
      return [{ type: event.type, call: call(event.callId), tool: event.tool, args: event.args }];
    }
    if (event.type === "approval_required") {
      const { id: _, approvalId: __, callId, ...ask } = event;
      return [{ ...ask, call: call(callId) }];
    }
    if (event.type === "tool_result") {
      const { type, ok, output } = event;
      return [{ type, call: call(event.callId), ok, output }];
    }
    return [];
  });
  const done = events.at(-1);
  if (done?.type !== "done" || !("steps" in done)) throw new Error("the Turn did not finish");
  const { partial, stopReason, steps } = done;
  return { said, reply: textOf(events), done: { partial, stopReason, steps } };
}

const REFUSED_BY_USER = "The user denied this call, or did not answer in time. It was not run.";

const ASKS = [
  {
    name: "an approved ask",
    script: APPROVED_TURN,
    decision: "approve",
    words: { verb: "List", target: "your Skills" },
    result: { ok: true, output: "No Skills." },
    stored: { verdict: "ask", ok: true, output: "No Skills." },
    step: "ok",
  },
  {
    name: "a denied ask",
    script: DENIED_TURN,
    decision: "deny",
    words: { verb: "Delete", target: "Schedule no-such-schedule" },
    result: { ok: false, output: REFUSED_BY_USER },
    stored: { verdict: "ask", ok: null, output: null },
    step: "denied",
  },
  {
    name: "a refused call",
    script: REFUSED_TURN,
    decision: "deny",
    words: undefined,
    result: { ok: false, output: REFUSED_TURN.calls[0].output },
    stored: { verdict: "deny", ok: null, output: null },
    step: "denied",
  },
] as const;

function describeAskContract(client: () => JuneClient): void {
  test.each(ASKS)("streams and stores $name", async (expected) => {
    const { script, decision, words, result, stored, step } = expected;
    const [{ tool, args }] = script.calls;

    const { sessionId, events } = await answeredTurn(client(), script.message, decision);

    const ask = words && { type: "approval_required", call: 0, tool, args, ...words };
    expect(told(events)).toEqual({
      said: [
        { type: "tool_call", call: 0, tool, args },
        ...(ask ? [ask] : []),
        { type: "tool_result", call: 0, ...result },
      ],
      reply: script.reply,
      done: { partial: false, stopReason: "end", steps: 2 },
    });
    const callId = events.flatMap((event) => (event.type === "tool_call" ? [event.callId] : []))[0];
    const { items } = await client().messages.list(sessionId);
    expect(
      items.map(({ role, content, partial, toolCalls }) => ({ role, content, partial, toolCalls })),
    ).toEqual([
      {
        role: "assistant",
        content: script.reply,
        partial: false,
        toolCalls: [{ callId, parentCallId: null, tool, args, ...stored }],
      },
      { role: "user", content: script.message, partial: false, toolCalls: [] },
    ]);
    const status = decision === "approve" ? "approved" : "denied";
    const asks = await client().approvals.list({ sessionId });
    expect(asks.map(({ id: _, createdAt: __, sessionId: ___, ...held }) => held)).toEqual(
      words ? [{ callId, tool, args, ...words, status }] : [],
    );
    const steps = await client().traces.get(traceIdOf(events));
    expect(steps.filter((each) => each.kind === "tool").map((each) => each.status)).toEqual([step]);
  });
}

/** Each step as the stream last had it. */
function streamedSteps(events: readonly StreamEvent[]) {
  const all = events.flatMap((event) => (event.type === "trace_step" ? [event] : []));
  return { all, latest: new Map(all.map(({ step }) => [step.id, step])) };
}

function describeTraceContract(client: () => JuneClient): void {
  test("lists a thread's traced Turns newest first, with their prompts", async () => {
    const { sessionId, events } = await turn(client(), "help");
    await client().messages.send(sessionId, { text: "help me" });
    await collect(client().stream(sessionId));

    const runs = await client().traces.list({ sessionId });

    expect(runs.map((run) => run.prompt)).toEqual(["help me", "help"]);
    expect(runs.at(-1)).toMatchObject({ sessionId, id: traceIdOf(events) });
    expect(await client().traces.list({ sessionId: unknown })).toEqual([]);
  });

  test("streams a Turn's steps after meta, ending as the trace then reads", async () => {
    const { events } = await turn(client(), "help");
    const traceId = traceIdOf(events);

    const { all, latest } = streamedSteps(events);
    const steps = await client().traces.get(traceId);

    expect(events[0]?.type).toBe("meta");
    expect(new Set(all.map((event) => event.traceId))).toEqual(new Set([traceId]));
    expect(all.some(({ step }) => step.status === "running")).toBe(true);
    const byId = new Map(steps.map((step) => [step.id, step]));
    expect(latest).toEqual(byId);
  });

  test("reads an answered Turn as steps from its input to its reply", async () => {
    const { events } = await turn(client(), "help");

    const steps = await client().traces.get(traceIdOf(events));

    expect(steps[0]?.startMs).toBe(0);
    expect(steps.map((step) => step.status)).toEqual(steps.map(() => "ok"));
    expect(steps.find((step) => step.kind === "input")?.code).toBe("help");
    expect(steps.find((step) => step.kind === "reply")?.code).toBe(textOf(events));
  });

  test("rejects a trace it does not know as not_found", async () => {
    const none = traceIdSchema.parse("no-such-trace");

    await expect(client().traces.get(none)).rejects.toMatchObject({ kind: "not_found" });
  });
}

function traceIdOf(events: readonly StreamEvent[]) {
  const [first] = events;
  if (first?.type !== "meta") throw new Error("a Turn starts with meta");
  return first.traceId;
}

/** The memories among `ids`, in the order `list` gives them. */
async function listed(client: JuneClient, ...ids: Memory["id"][]) {
  return (await client.memory.list()).filter((memory) => ids.includes(memory.id));
}

/** Each test makes its own memories, since both adapters keep them from one test to the next. */
function describeMemoryContract(client: () => JuneClient): void {
  const teach = (content: string, rest: Partial<MemoryCreateRequest> = {}) =>
    client().memory.create({ kind: "semantic", content, ...rest });

  test("lists a taught memory, as it answered it", async () => {
    const taught = await teach("harbour: closes at nine");

    expect(taught).toMatchObject({ kind: "semantic", content: "harbour: closes at nine" });
    expect(await listed(client(), taught.id)).toEqual([taught]);
  });

  test("lists memories by importance, then newest", async () => {
    const minor = await teach("order: minor", { importance: 0.2 });
    const major = await teach("order: major", { importance: 0.9 });
    // A Turn moves both clocks on, the fake's too, so that "newest" means something.
    await turn(client(), "help");
    const later = await teach("order: later", { importance: 0.2 });

    const order = await listed(client(), minor.id, major.id, later.id);

    expect(order.map((memory) => memory.id)).toEqual([major.id, later.id, minor.id]);
  });

  test("filters memories by kind", async () => {
    const fact = await teach("kind: a fact");
    const event = await teach("kind: an event", { kind: "episodic" });

    const episodic = (await client().memory.list({ kind: "episodic" })).map((memory) => memory.id);

    expect(episodic).toContain(event.id);
    expect(episodic).not.toContain(fact.id);
  });

  test("supersedes a memory with a new one, keeping its importance", async () => {
    const old = await teach("tea: green", { importance: 0.3 });

    const next = await client().memory.supersede(old.id, {
      kind: "semantic",
      content: "tea: black",
    });

    expect(next.id).not.toBe(old.id);
    expect(next).toMatchObject({ content: "tea: black", importance: 0.3 });
    expect(await listed(client(), old.id, next.id)).toEqual([next]);
  });

  test("forgets a memory for good, once", async () => {
    const taught = await teach("forget: me");

    await client().memory.forget(taught.id);

    expect(await listed(client(), taught.id)).toEqual([]);
    await expect(client().memory.forget(taught.id)).rejects.toMatchObject({ kind: "not_found" });
  });

  test("rejects superseding a memory it does not know as not_found", async () => {
    const none = memoryIdSchema.parse("no-such-memory");

    const superseded = client().memory.supersede(none, { kind: "semantic", content: "anything" });

    await expect(superseded).rejects.toMatchObject({ kind: "not_found" });
  });

  test("refuses a secret as validation, and stores nothing", async () => {
    const kept = await teach("guard: none yet");
    const secret = `key: sk-proj-${"a1B2c3D4".repeat(5)}`;
    const before = await client().memory.list();
    const refused = { kind: "validation", status: 422 };

    await expect(teach(secret)).rejects.toMatchObject(refused);
    await expect(
      client().memory.supersede(kept.id, { kind: "semantic", content: secret }),
    ).rejects.toMatchObject(refused);

    expect(await client().memory.list()).toEqual(before);
  });

  test("says memory_changed when a memory is taught and when it is forgotten", async () => {
    const controller = new AbortController();
    const events = client().events(controller.signal)[Symbol.asyncIterator]();
    const next = async () => (await events.next()).value?.type;
    expect(await next()).toBe("ready");

    const taught = await teach("live: one");
    expect(await next()).toBe("memory_changed");
    await client().memory.forget(taught.id);
    expect(await next()).toBe("memory_changed");

    controller.abort();
  });

  test("forgets every memory", async () => {
    await teach("all: gone");

    const { memoriesRemoved } = await client().memory.forgetAll();

    expect(memoriesRemoved).toBeGreaterThan(0);
    expect(await client().memory.list()).toEqual([]);
  });
}
