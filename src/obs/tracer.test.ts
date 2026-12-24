import { expect, test } from "bun:test";

import { fakeClock } from "@june/core";

import { InMemorySpanExporter } from "./in-memory-exporter.ts";
import { Tracer } from "./tracer.ts";

test("exports an ended span with name, trace id and attributes", () => {
  const exporter = new InMemorySpanExporter();
  const tracer = new Tracer(exporter, fakeClock());

  const span = tracer.startSpan("chat", {
    traceId: "trace-1",
    attributes: { "gen_ai.operation.name": "chat" },
  });
  span.setAttribute("gen_ai.usage.input_tokens", 12);
  span.end();

  const [exported] = exporter.spans;
  expect(exporter.spans).toHaveLength(1);
  expect(exported?.name).toBe("chat");
  expect(exported?.traceId).toBe("trace-1");
  expect(exported?.attributes).toEqual({
    "gen_ai.operation.name": "chat",
    "gen_ai.usage.input_tokens": 12,
  });
  expect(exported!.endTimeMs).toBeGreaterThanOrEqual(exported!.startTimeMs);
});

test("does not export a span until it ends", () => {
  const exporter = new InMemorySpanExporter();
  new Tracer(exporter, fakeClock()).startSpan("pending");
  expect(exporter.spans).toHaveLength(0);
});

test("generates a trace id and links child spans to their parent", () => {
  const exporter = new InMemorySpanExporter();
  const tracer = new Tracer(exporter, fakeClock());

  const parent = tracer.startSpan("request");
  const child = tracer.startSpan("tool", { parent });
  child.end();
  parent.end();

  const [childOut, parentOut] = exporter.spans;
  expect(parentOut?.traceId).toMatch(/^[0-9a-f]{32}$/);
  expect(childOut?.traceId).toBe(parentOut!.traceId);
  expect(childOut?.parentSpanId).toBe(parentOut!.spanId);
  expect(parentOut?.parentSpanId).toBeUndefined();
});

test("ending a span twice exports it once", () => {
  const exporter = new InMemorySpanExporter();
  const span = new Tracer(exporter, fakeClock()).startSpan("once");
  span.end();
  span.end();
  expect(exporter.spans).toHaveLength(1);
});

test("records error status", () => {
  const exporter = new InMemorySpanExporter();
  const span = new Tracer(exporter, fakeClock()).startSpan("fails");
  span.setError("boom");
  span.end();
  expect(exporter.spans[0]?.status).toEqual({ code: "error", message: "boom" });
});

test("a span is open, and watchers hear of it, from its start to its end", () => {
  const tracer = new Tracer(new InMemorySpanExporter(), fakeClock());
  let changes = 0;
  const stop = tracer.watch("trace-1", () => (changes += 1));

  const span = tracer.startSpan("turn", { traceId: "trace-1" });
  tracer.startSpan("other", { traceId: "trace-2" }).end();
  span.setAttribute("a", 1);

  expect(tracer.openSpans("trace-1")).toMatchObject([{ name: "turn", attributes: { a: 1 } }]);
  expect(changes).toBe(1);

  span.end();
  expect(tracer.openSpans("trace-1")).toEqual([]);
  expect(changes).toBe(2);

  stop();
  tracer.startSpan("late", { traceId: "trace-1" }).end();
  expect(changes).toBe(2);
});
