import { test, expect } from "bun:test";
import { Glob } from "bun";
import { readFileSync } from "node:fs";
import type {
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
