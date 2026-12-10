import { expect, test } from "bun:test";

import { fakeClock, type ILogger } from "@june/core";

import { JsonLogger } from "./json-logger.ts";

const mask = (text: string): string => text.replace(/sk-[A-Za-z0-9]+/g, "[REDACTED:secret]");

function makeLogger(level: "debug" | "info" | "warn" | "error" = "info"): {
  logger: ILogger;
  lines: string[];
} {
  const lines: string[] = [];
  const logger = new JsonLogger({
    level,
    clock: fakeClock(),
    redact: mask,
    write: (line) => lines.push(line),
  });
  return { logger, lines };
}

const parse = (line: string | undefined): Record<string, unknown> =>
  JSON.parse(line ?? "{}") as Record<string, unknown>;

test("writes one JSON line per call with level, message and time", () => {
  const { logger, lines } = makeLogger();

  logger.info("hello", { count: 2 });

  expect(lines).toHaveLength(1);
  expect(parse(lines[0])).toMatchObject({ level: "info", msg: "hello", count: 2 });
  expect(typeof parse(lines[0]).time).toBe("string");
});

test("drops calls below the configured level", () => {
  const { logger, lines } = makeLogger("warn");

  logger.debug("a");
  logger.info("b");
  logger.warn("c");
  logger.error("d");

  expect(lines.map((line) => parse(line).msg)).toEqual(["c", "d"]);
});

test("child binds user_id, session_id, trace_id and span_id to every line", () => {
  const { logger, lines } = makeLogger();

  logger.child({ userId: "u1", sessionId: "s1", traceId: "t1", spanId: "p1" }).info("bound");

  expect(parse(lines[0])).toMatchObject({
    user_id: "u1",
    session_id: "s1",
    trace_id: "t1",
    span_id: "p1",
  });
});

test("a child of a child keeps earlier bindings and adds new ones", () => {
  const { logger, lines } = makeLogger();

  logger.child({ traceId: "t1" }).child({ spanId: "p1" }).info("x");

  expect(parse(lines[0])).toMatchObject({ trace_id: "t1", span_id: "p1" });
});

test("a field cannot overwrite a bound key", () => {
  const { logger, lines } = makeLogger();

  logger.child({ traceId: "t1" }).info("x", { trace_id: "forged", msg: "forged" });

  expect(parse(lines[0])).toMatchObject({ trace_id: "t1", msg: "x" });
});

test("a message or field holding a secret is written in redacted form", () => {
  const { logger, lines } = makeLogger();

  logger.warn("key sk-abc123 leaked", { detail: "again sk-xyz789" });

  expect(lines[0]).not.toContain("sk-abc123");
  expect(lines[0]).not.toContain("sk-xyz789");
  expect(parse(lines[0]).msg).toBe("key [REDACTED:secret] leaked");
});
