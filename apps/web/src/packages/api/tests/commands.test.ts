import { approvalListSchema } from "@june/contracts/approvals";
import type { StreamEvent } from "@june/contracts/stream";
import { expect, test, vi } from "vitest";
import type { JuneClient } from "../client.ts";
import { createFakeClient, type FakeSeed } from "../fake.ts";
import { manualClock, steppingClock } from "./manual-clock.ts";

// The manual clock starts on Friday 2026-01-02 at 12:00 UTC.

const SEED: FakeSeed = {
  threads: [],
  schedules: [],
  memories: [
    { id: "mara", content: "mara: left ankle" },
    { id: "gate", content: "east gate: opens at dusk" },
  ],
};

const fake = () => createFakeClient({ seed: SEED, clock: steppingClock() });

async function start(client: JuneClient, text: string) {
  const { sessionId } = await client.threads.create();
  await client.messages.send(sessionId, { text });
  return sessionId;
}

/** Reads the whole Turn, answering its ask if it has one. */
async function run(client: JuneClient, text: string, decision?: "approve" | "deny") {
  const sessionId = await start(client, text);
  const events: StreamEvent[] = [];
  for await (const event of client.stream(sessionId)) {
    events.push(event);
    if (event.type === "approval_required" && decision) {
      await client.approvals.decide(event.approvalId, { sessionId, decision });
    }
  }
  const reply = events.map((e) => (e.type === "delta" ? e.text : "")).join("");
  const [stored] = (await client.messages.list(sessionId)).items;
  return { sessionId, events, reply, stored };
}

const contents = async (client: JuneClient) =>
  (await client.memory.list()).map((m) => m.content).toSorted();

test("remember adds a memory, and keeps one per key", async () => {
  const client = fake();

  const first = await run(client, "Remember that the water tap is broken.");
  await run(client, "remember the water tap is fixed");

  expect(first.reply).toBe("Noted. water tap: is broken.");
  expect(first.stored?.toolCalls).toMatchObject([{ tool: "memory.write", ok: true }]);
  expect(await contents(client)).toEqual([
    "east gate: opens at dusk",
    "mara: left ankle",
    "water tap: is fixed",
  ]);
});

test("supersedes what it already knows with a new memory", async () => {
  const client = fake();
  await run(client, "remember the water tap is broken");
  const old = (await client.memory.list()).find((m) => m.content === "water tap: is broken");
  if (!old) throw new Error("no memory");

  await run(client, "remember the water tap is fixed");

  const listed = await client.memory.list();
  const next = listed.find((m) => m.content === "water tap: is fixed");
  expect(next).toMatchObject({ kind: "semantic", importance: 0.7 });
  expect(next?.id).not.toBe(old.id);
  expect(listed.map((m) => m.id)).not.toContain(old.id);
});

test("refuses to remember a secret", async () => {
  const client = fake();

  const { reply, stored, events } = await run(
    client,
    "remember the door key is AKIAABCDEFGHIJKLMNOP",
  );

  expect(reply).toMatch(/^No\. I don't keep secrets\./);
  expect(events.find((e) => e.type === "tool_result")).toMatchObject({ ok: false });
  expect(stored?.toolCalls).toMatchObject([{ verdict: "deny", ok: null }]);
  expect(await contents(client)).toHaveLength(2);
});

test("schedules a reminder that mentions a password in plain words", async () => {
  const client = fake();

  await run(client, "remind me to reset my password daily at 7");

  expect((await client.schedules.list()).map((schedule) => schedule.prompt)).toContain(
    "Reset my password.",
  );
});

test.each([
  ["check the wind every 15 minutes", "*/15 * * * *", "Check the wind.", "scheduled_result"],
  ["every 2 hours scan the radio", "0 */2 * * *", "Scan the radio.", "error"],
  ["remind me to drink water daily at 6pm", "0 18 * * *", "Drink water.", "scheduled_result"],
  ["count heads on weekdays at 9:30", "30 9 * * 1-5", "Count heads.", "scheduled_result"],
  [
    "schedule a perimeter check every morning",
    "0 7 * * *",
    "A perimeter check.",
    "scheduled_result",
  ],
])("schedules '%s' as %s", async (text, cron, prompt, firstPost) => {
  const client = fake();

  const { stored, sessionId } = await run(client, text);

  expect(await client.schedules.list()).toMatchObject([{ cron, prompt, status: "active" }]);
  expect(stored?.toolCalls).toMatchObject([{ tool: "cronjob", ok: true }]);

  const [schedule] = await client.schedules.list();
  if (schedule) await client.schedules.runNow(schedule.id);
  await vi.waitFor(async () => {
    const [result] = (await client.messages.list(sessionId)).items;
    expect(result?.kind).toBe(firstPost);
  });
});

test("says when a new schedule first runs", async () => {
  const { reply } = await run(fake(), "check the wind every 15 minutes");

  expect(reply).toMatch(/runs every 15 min\. First one at 12:15 UTC\./);
});

test("delete asks first, and forgets on approval", async () => {
  const client = fake();

  const { events, reply, stored, sessionId } = await run(client, "delete mara", "approve");

  const ask = events.find((e) => e.type === "approval_required");
  expect(ask).toMatchObject({
    tool: "memory.forget",
    args: { verb: "Delete", target: "mara", scope: "(1 memory)" },
  });
  expect(events.find((e) => e.type === "tool_result")).toMatchObject({ ok: true });
  expect(reply).toBe(
    "That forgets 1 memory. I won't get it back. Your call.\n\nGone. mara won't come up again.",
  );
  expect(stored).toMatchObject({ content: reply });
  expect(stored?.toolCalls).toMatchObject([{ verdict: "ask", ok: true }]);
  expect(await contents(client)).toEqual(["east gate: opens at dusk"]);
  const approvals = approvalListSchema.parse(await client.approvals.list({ sessionId }));
  expect(approvals).toMatchObject([{ status: "approved", tool: "memory.forget" }]);
});

test("a denied delete leaves everything", async () => {
  const client = fake();

  const { reply, stored, events } = await run(client, "delete the mara", "deny");

  expect(reply).toMatch(/Leaving it\.$/);
  expect(events.find((e) => e.type === "tool_result")).toMatchObject({ ok: false });
  expect(stored?.toolCalls).toMatchObject([{ verdict: "ask", ok: null, output: null }]);
  expect(await contents(client)).toHaveLength(2);
});

test("cancelling while an ask is open denies it", async () => {
  const client = fake();
  const sessionId = await start(client, "wipe the depot cache");

  for await (const event of client.stream(sessionId)) {
    if (event.type === "approval_required") {
      expect(await client.approvals.list({ status: "pending" })).toHaveLength(1);
      await client.cancel(sessionId);
    }
  }

  const [approval] = await client.approvals.list();
  expect(approval?.status).toBe("denied");
  if (!approval) return;
  await expect(
    client.approvals.decide(approval.id, { sessionId, decision: "approve" }),
  ).rejects.toMatchObject({ kind: "validation", status: 409 });
});

test("an approval answers only to its own thread", async () => {
  const client = createFakeClient({
    seed: { approvals: [{ id: "a1", sessionId: "s1", tool: "files.delete" }] },
    clock: manualClock(),
  });
  const [approval] = await client.approvals.list();
  if (!approval) throw new Error("no approval");
  const { sessionId } = await client.threads.create();

  await expect(
    client.approvals.decide(approval.id, { sessionId, decision: "approve" }),
  ).rejects.toMatchObject({ kind: "not_found" });
  await expect(
    client.approvals.decide(approval.id, { sessionId: approval.sessionId, decision: "approve" }),
  ).resolves.toEqual({ approvalId: "a1", decision: "approved" });
});

test("small talk recalls the memories it names", async () => {
  const { reply, stored } = await run(fake(), "how is mara");

  expect(reply).toMatch(/^What I have: mara, left ankle\./);
  expect(stored?.toolCalls).toMatchObject([{ tool: "memory.recall" }]);
});

test("a tool takes effect without the stream being read", async () => {
  const client = fake();

  await start(client, "remember the tap is broken");

  await vi.waitFor(async () => expect(await contents(client)).toContain("tap: is broken"));
});

test("an ask waits for its answer while nothing reads the stream", async () => {
  const client = fake();
  const sessionId = await start(client, "delete mara");

  await vi.waitFor(async () =>
    expect(await client.approvals.list({ status: "pending" })).toHaveLength(1),
  );
  expect((await client.messages.list(sessionId)).items).toHaveLength(1);
  const [ask] = await client.approvals.list();
  if (!ask) throw new Error("no ask");
  await client.approvals.decide(ask.id, { sessionId, decision: "approve" });

  await vi.waitFor(async () =>
    expect(await contents(client)).toEqual(["east gate: opens at dusk"]),
  );
});

test("refuses a schedule that would fire within 15 minutes", async () => {
  const june = fake();
  const before = (await june.schedules.list()).length;

  const { reply } = await run(june, "check the wind every 5 minutes");

  expect(reply).toContain("at least 15 minutes apart");
  expect(await june.schedules.list()).toHaveLength(before);
});

test("schedules private text redacted, as June's cronjob Tool does", async () => {
  const june = fake();

  const { reply, stored } = await run(june, "remind me to mail ada@example.com daily at 7");

  expect((await june.schedules.list()).map(({ name, prompt }) => ({ name, prompt }))).toEqual([
    { name: "Mail [REDACTED:email]", prompt: "Mail [REDACTED:email]." },
  ]);
  expect(stored?.toolCalls).toMatchObject([{ tool: "cronjob", ok: true }]);
  expect(JSON.stringify(stored?.toolCalls)).not.toContain("ada@example.com");
  expect(reply).not.toContain("ada@example.com");
});
