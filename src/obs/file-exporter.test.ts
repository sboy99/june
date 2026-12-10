import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { fakeClock } from "@june/core";

import { FileSpanExporter } from "./file-exporter.ts";
import { Tracer } from "./tracer.ts";

test("appends one JSON line per ended span, creating directories", () => {
  const path = join(mkdtempSync(join(tmpdir(), "june-obs-")), "nested", "traces.jsonl");
  const tracer = new Tracer(new FileSpanExporter(path), fakeClock());

  tracer.startSpan("a", { traceId: "t1" }).end();
  tracer.startSpan("b", { traceId: "t1" }).end();

  const lines = readFileSync(path, "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  expect(lines.map((s) => s.name)).toEqual(["a", "b"]);
  expect(lines[0].traceId).toBe("t1");
});
