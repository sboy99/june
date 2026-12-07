import { test, expect } from "bun:test";
import { Glob } from "bun";
import { readFileSync } from "node:fs";
import { completeText } from "@june/core";
import type {
  Chunk,
  Message,
  Session,
  Tier,
  ISessionRepository,
  IMessageRepository,
  Envelope,
  IAuditLog,
  IEventBus,
  IGuard,
  IMemoryAdmin,
  IMemoryReader,
  IMemoryRepository,
  IMemoryWriter,
  IModelGateway,
  ITool,
  IToolRuntime,
} from "@june/core";

const sources = [...new Glob("*.ts").scanSync(import.meta.dir)].filter(
  (file) => !file.endsWith(".test.ts"),
);
const read = (file: string) => readFileSync(`${import.meta.dir}/${file}`, "utf8");

test("core sources import only from sibling core files", () => {
  const offenders = sources.filter((file) => /from\s+["'](?!\.\/)/.test(read(file)));
  expect(offenders).toEqual([]);
});

test("core declares no classes", () => {
  const offenders = sources.filter((file) => /\bclass\s+\w+/.test(read(file)));
  expect(offenders).toEqual([]);
});

test("Envelope and the ten interfaces are exported from @june/core", () => {
  type Interfaces = [
    IGuard,
    IModelGateway,
    ITool,
    IToolRuntime,
    IMemoryReader,
    IMemoryWriter,
    IMemoryAdmin,
    IMemoryRepository,
    IEventBus,
    IAuditLog,
  ];
  const envelope: Envelope = {
    userId: "local",
    sessionId: "session-1",
    traceId: "trace-1",
    principal: "user",
  };
  const interfaceCount: Interfaces["length"] = 10;
  expect(interfaceCount).toBe(10);
  expect(envelope.principal).toBe("user");
});

const testEnvelope: Envelope = { userId: "u", sessionId: "s", traceId: "t", principal: "user" };

function gatewayOf(chunks: readonly Chunk[]): { gateway: IModelGateway; tiers: Tier[] } {
  const tiers: Tier[] = [];
  const gateway: IModelGateway = {
    async *stream(_request, tier) {
      tiers.push(tier);
      for (const chunk of chunks) yield chunk;
    },
  };
  return { gateway, tiers };
}

test("completeText joins deltas and returns the reported model and usage", async () => {
  const { gateway, tiers } = gatewayOf([
    { type: "delta", text: "Hel" },
    { type: "delta", text: "lo" },
    { type: "usage", usage: { inputTokens: 3, outputTokens: 2 }, model: "m1" },
  ]);
  const response = await completeText(gateway, { envelope: testEnvelope, messages: [] }, "small");
  expect(response).toEqual({
    content: "Hello",
    model: "m1",
    usage: { inputTokens: 3, outputTokens: 2 },
  });
  expect(tiers).toEqual(["small"]);
});

test("completeText reports zero usage and empty model when the stream has no usage chunk", async () => {
  const { gateway } = gatewayOf([{ type: "delta", text: "x" }]);
  const response = await completeText(gateway, { envelope: testEnvelope, messages: [] }, "main");
  expect(response).toEqual({ content: "x", model: "", usage: { inputTokens: 0, outputTokens: 0 } });
});

test("completeText propagates a stream failure", async () => {
  const gateway: IModelGateway = {
    async *stream() {
      yield { type: "delta", text: "partial" } as const;
      throw new Error("boom");
    },
  };
  await expect(
    completeText(gateway, { envelope: testEnvelope, messages: [] }, "main"),
  ).rejects.toThrow("boom");
});

test("session and message types and repositories are exported from @june/core", () => {
  const session: Session = { id: "s", userId: "u", channel: "api", createdAt: "now" };
  const message: Message = {
    id: "m",
    sessionId: "s",
    userId: "u",
    role: "user",
    content: "hi",
    redactions: [{ kind: "email", count: 1 }],
    partial: false,
    traceId: "t",
    createdAt: "now",
  };
  const repositories: [ISessionRepository | null, IMessageRepository | null] = [null, null];
  expect(session.channel).toBe("api");
  expect(message.redactions[0]?.count).toBe(1);
  expect(repositories).toHaveLength(2);
});
