// S1b: JUNE_FAKE_MODEL=1 wires the fake gateway and embedder, so a full Turn runs with no network.
import { expect, test } from "bun:test";

import { createModels, FAKE_MODEL_REPLY } from "@app/api/shared/models.ts";
import { loadConfig, SecretStore } from "@june/config";
import { fakeClock } from "@june/core";
import { InMemorySpanExporter, Tracer } from "@june/obs";
import { JuneDb } from "@june/store";

import { createEvalApp } from "../support/eval-app.ts";

test("a full Turn runs on the models built with JUNE_FAKE_MODEL=1", async () => {
  const env = { JUNE_FAKE_MODEL: "1" };
  const clock = fakeClock(1_000_000);
  const db = JuneDb.open(":memory:");
  try {
    const models = createModels({
      config: loadConfig(env),
      env,
      secrets: new SecretStore(env),
      tracer: new Tracer(new InMemorySpanExporter(), clock),
      clock,
      audit: { append: async () => {} },
    });
    const { app, sessions } = await createEvalApp({
      db,
      userId: "u1",
      gateway: models.gateway,
      memory: { embedder: models.embedder },
    });
    const session = await sessions.create("u1", "api");

    const response = await app.request(`/sessions/${session.id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "hello" }),
    });
    const body = await response.text();

    expect(response.status).toBe(200);
    expect(body).toContain(FAKE_MODEL_REPLY);
    expect(body).toContain("event: done");
  } finally {
    db.close();
  }
});
