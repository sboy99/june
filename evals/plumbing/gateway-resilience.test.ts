import { expect, test } from "bun:test";

import { fakeClock } from "@june/core";
import {
  FakeModelGateway,
  ModelGateway,
  ModelProviderError,
  type ModelStreamProvider,
} from "@june/gateway";
import { InMemoryMetrics, InMemorySpanExporter, Tracer } from "@june/obs";
import { JuneDb, SqliteAuditLog } from "@june/store";

import { createEvalApp } from "../support/eval-app.ts";

const USAGE = { inputTokens: 1, outputTokens: 1 };
const PRIMARY_CALLS_TO_TRIP = 3;

/** Hard Eval (spec exit criterion 4): a dead primary trips the breaker and the next call is served by the fallback within one call. */
test("killing the primary trips the breaker, and the next Turn goes to the fallback without touching the primary", async () => {
  // Arrange: the primary is down with 503s; the fallback answers.
  const calls: string[] = [];
  const backup = new FakeModelGateway([
    { type: "delta", text: "Hello from the fallback." },
    { type: "usage", usage: USAGE, model: "backup" },
  ]);
  const provider: ModelStreamProvider = {
    async *stream(request, model) {
      calls.push(model);
      if (model === "primary") throw new ModelProviderError("Model provider is unavailable", 503);
      yield* backup.stream(request, "main");
    },
  };
  const db = JuneDb.open(":memory:");
  try {
    const clock = fakeClock();
    const metrics = new InMemoryMetrics();
    const gateway = new ModelGateway(
      provider,
      { main: "primary", small: "primary" },
      new Tracer(new InMemorySpanExporter(), clock),
      clock,
      {
        fallbackModel: "backup",
        audit: new SqliteAuditLog(db),
        metrics,
        breaker: { failureThreshold: PRIMARY_CALLS_TO_TRIP, cooldownMs: 30_000 },
        retry: { maxRetries: PRIMARY_CALLS_TO_TRIP - 1, baseDelayMs: 1, maxDelayMs: 2 },
      },
    );
    const { app } = await createEvalApp({ db, userId: "u1", gateway });
    const turn = async (): Promise<string> => {
      const created = await app.request("/sessions", { method: "POST" });
      const { sessionId } = (await created.json()) as { sessionId: string };
      const res = await app.request(`/sessions/${sessionId}/messages`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ content: "hi" }),
      });
      return res.text();
    };

    // Act: the first Turn burns the primary's retries and trips the breaker; the second must not call it.
    const first = await turn();
    const primaryCallsAfterFirst = calls.filter((m) => m === "primary").length;
    const second = await turn();

    // Assert
    expect(first).toContain("Hello from the fallback.");
    expect(second).toContain("Hello from the fallback.");
    expect(second).not.toContain("event: error");
    expect(primaryCallsAfterFirst).toBe(PRIMARY_CALLS_TO_TRIP);
    expect(calls.filter((m) => m === "primary")).toHaveLength(PRIMARY_CALLS_TO_TRIP);
    expect(
      metrics.counterValue("model.breaker.transition", {
        model: "primary",
        from: "closed",
        to: "open",
      }),
    ).toBe(1);
  } finally {
    db.close();
  }
});
