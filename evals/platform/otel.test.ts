import { expect, test } from "bun:test";

import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace-base";

test("OpenTelemetry creates and exports one span", async () => {
  const exporter = new InMemorySpanExporter();
  const provider = new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] });

  provider.getTracer("smoke").startSpan("smoke-span").end();
  await provider.forceFlush();

  expect(exporter.getFinishedSpans().map((span) => span.name)).toEqual(["smoke-span"]);
  await provider.shutdown();
});
