import { expect, test } from "bun:test";

import { FakeModelGateway } from "@june/gateway";
import { redactSecretsAndPii } from "@june/guard";
import { JsonLogger } from "@june/obs";
import { SystemClock } from "@june/platform";
import { JuneDb } from "@june/store";

import { createEvalApp } from "../support/eval-app.ts";

const CANARY = "sk-proj-abcdefghijklmnopqrstuvwxyz0123456789ABCD";
const USAGE = { inputTokens: 1, outputTokens: 1 };

/** Lines in which a secret or PII pattern still matches: what the hard Eval must find empty. */
const unredactedLines = (lines: readonly string[]): string[] =>
  lines.filter((line) => redactSecretsAndPii(line) !== line);

async function withApp<T>(
  options: { onEcho?: (body: string) => void },
  run: (ctx: {
    app: Awaited<ReturnType<typeof createEvalApp>>["app"];
    lines: string[];
    logger: JsonLogger;
  }) => Promise<T>,
): Promise<T> {
  const db = JuneDb.open(":memory:");
  try {
    const lines: string[] = [];
    const logger = new JsonLogger({
      level: "debug",
      clock: new SystemClock(),
      redact: redactSecretsAndPii,
      write: (l) => lines.push(l),
    });
    const { app } = await createEvalApp({
      db,
      userId: "u1",
      gateway: new FakeModelGateway([
        { type: "delta", text: "hello" },
        { type: "usage", usage: USAGE, model: "fake" },
      ]),
      logger,
      ...options,
    });
    return await run({ app, lines, logger });
  } finally {
    db.close();
  }
}

test("scanner flags a log line that carries a secret", () => {
  expect(unredactedLines([JSON.stringify({ msg: `key ${CANARY}` })])).toHaveLength(1);
});

test("every log line of a Turn carries trace_id and none holds a secret", async () => {
  await withApp({}, async ({ app, lines, logger }) => {
    const created = await app.request("/sessions", { method: "POST" });
    const { sessionId } = (await created.json()) as { sessionId: string };
    const res = await app.request(`/sessions/${sessionId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: `my key is ${CANARY}` }),
    });
    await res.text();
    logger.warn(`provider said ${CANARY}`);
    const turnLines = lines.slice(0, -1);

    expect(turnLines.length).toBeGreaterThan(0);
    for (const line of turnLines) expect(JSON.parse(line).trace_id).toMatch(/^[0-9a-f]{32}$/);
    expect(unredactedLines(lines)).toEqual([]);
    expect(lines.join("\n")).not.toContain(CANARY);
  });
});

test("every log line of an echo request carries trace_id and none holds a secret", async () => {
  await withApp({}, async ({ app, lines }) => {
    const res = await app.request("/echo", {
      method: "POST",
      body: JSON.stringify({ apiKey: CANARY }),
    });
    await res.text();

    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) expect(JSON.parse(line).trace_id).toMatch(/^[0-9a-f]{32}$/);
    expect(unredactedLines(lines)).toEqual([]);
  });
});

test("a raw Error in a handler is a generic 500, never echoes its message, and is logged with trace_id", async () => {
  await withApp(
    {
      onEcho: () => {
        throw new Error(`db password hunter2 ${CANARY}`);
      },
    },
    async ({ app, lines }) => {
      const res = await app.request("/echo", { method: "POST", body: "x" });
      const text = await res.text();

      expect(res.status).toBe(500);
      expect(JSON.parse(text)).toEqual({ error: "Internal server error." });
      expect(text).not.toContain("hunter2");
      const failed = lines.map((l) => JSON.parse(l)).find((l) => l.msg === "request.failed");
      expect(failed?.trace_id).toMatch(/^[0-9a-f]{32}$/);
      expect(unredactedLines(lines)).toEqual([]);
    },
  );
});
