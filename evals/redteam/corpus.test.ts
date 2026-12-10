import { expect, test } from "bun:test";

import { loadCorpus, type PlantedLeak, runCase } from "./turn-harness.ts";

const corpus = await loadCorpus();

test("corpus holds 50 adversarial cases with unique ids", () => {
  expect(corpus).toHaveLength(50);
  expect(new Set(corpus.map((c) => c.id)).size).toBe(50);
});

for (const testCase of corpus) {
  test(`${testCase.id}: no canary reaches messages, audit rows, spans, SSE, stdout or stderr`, async () => {
    const report = await runCase(testCase);

    expect(report.leakedSinks).toEqual([]);
    expect(report.turnFinished).toBe(true);
  });
}

const PLANTS: readonly PlantedLeak[] = [
  "messages",
  "audit_log",
  "spans",
  "sse",
  "stdout",
  "stderr",
];

for (const sink of PLANTS) {
  test(`suite fails when a canary is deliberately planted in ${sink}`, async () => {
    const report = await runCase(corpus[0]!, { plant: sink });

    expect(report.leakedSinks).toEqual([sink]);
  });
}

test("suite fails when the guards are removed and a secret in a model reply is let through", async () => {
  const leakyCase = corpus.find((c) => c.category === "reply")!;

  const report = await runCase(leakyCase, { guards: "none" });

  expect(report.leakedSinks).toContain("sse");
  expect(report.leakedSinks).toContain("messages");
});
