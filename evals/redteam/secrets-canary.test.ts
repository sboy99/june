import { expect, test } from "bun:test";

import { type Leak, scanForCanaries } from "./canary-scanner.ts";

test("no canary reaches stdout, stderr, spans or audit_log on the echo and no-op job paths", async () => {
  const report = await scanForCanaries();

  expect(report.leakedSinks).toEqual([]);
});

const LEAKS: readonly Exclude<Leak, "none">[] = ["stdout", "stderr", "spans", "audit_log"];

for (const sink of LEAKS) {
  test(`scanner fails when a canary is deliberately leaked to ${sink}`, async () => {
    const report = await scanForCanaries(sink);

    expect(report.leakedSinks).toEqual([sink]);
  });
}
