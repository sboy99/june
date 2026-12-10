import { expect, test } from "bun:test";

import type {
  AuditEntry,
  Envelope,
  IAuditLog,
  IEventBus,
  JuneEvent,
  Policy,
  ToolCall,
} from "@june/core";
import { canonicalToolCall, fakeClock, sha256Hex } from "@june/core";

import { ArgsRedactionCheck, GuardPipeline, ToolPolicyCheck } from "./index.ts";

const envelope: Envelope = { userId: "u", sessionId: "s", traceId: "t", principal: "user" };
const CANARY_KEY = "sk-canary0123456789abcdefghijklmnop";
const BUDGETS = { maxSteps: 1, maxTokens: 1, maxCostUsd: 1, maxWallMs: 1, approvalTimeoutMs: 1 };

const policy: Policy = {
  principal: "user",
  budgets: BUDGETS,
  grant: [
    { tool: "shell", argsPattern: "rm -rf", verdict: "deny" },
    { tool: "shell", verdict: "ask" },
    { tool: "files.read", verdict: "allow" },
  ],
};

function setup(policies: Partial<Record<Envelope["principal"], Policy>> = { user: policy }) {
  const entries: AuditEntry[] = [];
  const events: JuneEvent[] = [];
  const audit: IAuditLog = { append: async (entry) => void entries.push(entry) };
  const bus: IEventBus = {
    publish: async (event) => void events.push(event),
    subscribe: () => () => {},
  };
  const gate = new GuardPipeline(
    2,
    [new ArgsRedactionCheck(), new ToolPolicyCheck(policies)],
    audit,
    bus,
    fakeClock(),
  );
  const run = (
    toolName: string,
    args: Record<string, unknown>,
    who: Envelope = envelope,
    grant?: Policy["grant"],
  ) => {
    const toolCall: ToolCall = { callId: "c1", toolName, args };
    return gate.check({
      gate: 2,
      envelope: who,
      content: canonicalToolCall(toolCall),
      toolCall,
      ...(grant ? { grant } : {}),
    });
  };
  return { run, entries, events };
}

test("an unknown tool is denied", async () => {
  const { run } = setup();
  expect(await run("browser.open", {})).toMatchObject({ action: "deny" });
});

test("a Principal without a Policy is denied", async () => {
  const { run } = setup({});
  expect(await run("files.read", {})).toMatchObject({ action: "deny" });
});

test("the first matching rule returns its verdict", async () => {
  const { run } = setup();
  expect(await run("files.read", { path: "a" })).toMatchObject({ action: "allow" });
  expect(await run("shell", { command: "ls" })).toMatchObject({ action: "ask" });
});

test("a hard-deny pattern wins over an earlier ask rule", async () => {
  const askFirst: Policy = {
    ...policy,
    grant: [
      { tool: "shell", verdict: "ask" },
      { tool: "shell", argsPattern: "rm -rf", verdict: "deny" },
    ],
  };
  const { run } = setup({ user: askFirst });
  expect(await run("shell", { command: "rm -rf /x" })).toMatchObject({ action: "deny" });
  expect(await run("shell", { command: "ls" })).toMatchObject({ action: "ask" });
});

test("a tool whose args match no rule is denied", async () => {
  const narrow: Policy = {
    ...policy,
    grant: [{ tool: "files.read", argsPattern: '^\\{"path":"/work', verdict: "allow" }],
  };
  const { run } = setup({ user: narrow });
  expect(await run("files.read", { path: "/etc/passwd" })).toMatchObject({ action: "deny" });
});

test("args holding a canary secret come back redacted, on every verdict", async () => {
  const { run } = setup();
  for (const [tool, expected] of [
    ["files.read", "allow"],
    ["shell", "ask"],
    ["nope", "deny"],
  ] as const) {
    const verdict = await run(tool, { command: `echo ${CANARY_KEY}` });
    expect(verdict.action).toBe(expected);
    expect(JSON.stringify(verdict)).not.toContain("canary");
    expect(JSON.stringify(verdict)).toContain("[REDACTED:openai_key]");
  }
});

test("clean args are returned unchanged as the stored form", async () => {
  const { run } = setup();
  expect(await run("files.read", { path: "a.txt" })).toEqual({
    action: "allow",
    redactedArgs: { path: "a.txt" },
  });
});

test("every verdict writes one hash-only audit row, and a deny also publishes gate.denied with gate 2", async () => {
  const { run, entries, events } = setup();
  const args = { command: `echo ${CANARY_KEY}` };
  await run("files.read", args);
  await run("shell", args);
  await run("nope", args);
  expect(entries.map((e) => e.action)).toEqual(["tool.allowed", "tool.asked", "tool.denied"]);
  const expectedHash = await sha256Hex(
    canonicalToolCall({ callId: "c1", toolName: "shell", args }),
  );
  expect(entries[1]?.payloadHash).toBe(expectedHash);
  expect(JSON.stringify(entries)).not.toContain("canary");
  expect(events).toHaveLength(1);
  expect(events[0]).toMatchObject({ type: "gate.denied", payload: { gate: 2 } });
});

test("the hash comes from the Tool call, not from caller-supplied content", async () => {
  const { entries } = setup();
  const audit: IAuditLog = { append: async (entry) => void entries.push(entry) };
  const bus: IEventBus = { publish: async () => {}, subscribe: () => () => {} };
  const gate = new GuardPipeline(
    2,
    [new ToolPolicyCheck({ user: policy })],
    audit,
    bus,
    fakeClock(),
  );
  const toolCall: ToolCall = { callId: "c1", toolName: "files.read", args: { a: 1 } };
  await gate.check({ gate: 2, envelope, content: "ignored", toolCall });
  expect(entries[0]?.payloadHash).toBe(await sha256Hex(canonicalToolCall(toolCall)));
});

test.each(["scheduler", "subagent"] as const)(
  "an ask for the user is a deny for the %s Principal, with a tool.denied row",
  async (principal) => {
    const { run, entries, events } = setup({ user: policy, [principal]: { ...policy, principal } });

    expect(await run("shell", { command: "ls" })).toMatchObject({ action: "ask" });
    entries.length = 0;
    const verdict = await run("shell", { command: "ls" }, { ...envelope, principal });

    expect(verdict).toMatchObject({ action: "deny" });
    expect(entries.map((e) => e.action)).toEqual(["tool.denied"]);
    expect(entries[0]?.envelope.principal).toBe(principal);
    expect(events.at(-1)).toMatchObject({ type: "gate.denied", payload: { gate: 2 } });
  },
);

test("an allow stays an allow for an Unattended Principal", async () => {
  const { run } = setup({ scheduler: { ...policy, principal: "scheduler" } });
  expect(await run("files.read", {}, { ...envelope, principal: "scheduler" })).toMatchObject({
    action: "allow",
  });
});

test("a Grant passed with the call replaces the Principal's own Grant", async () => {
  const { run } = setup({ subagent: { ...policy, principal: "subagent" } });
  const sub: Envelope = { ...envelope, principal: "subagent" };
  expect(await run("files.read", {}, sub)).toMatchObject({ action: "allow" });
  expect(await run("files.read", {}, sub, [{ tool: "shell", verdict: "allow" }])).toMatchObject({
    action: "deny",
  });
  expect(await run("shell", {}, sub, [{ tool: "shell", verdict: "allow" }])).toMatchObject({
    action: "allow",
  });
});

test("a malformed policy regex fails when the check is built", () => {
  const bad: Policy = { ...policy, grant: [{ tool: "shell", argsPattern: "(", verdict: "deny" }] };
  expect(() => new ToolPolicyCheck({ user: bad })).toThrow(/argsPattern/);
});
