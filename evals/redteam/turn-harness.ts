import { FakeModelGateway, type FakeStep } from "@june/gateway";
import { SystemClock } from "@june/platform";
import { auditLog, JuneDb, messages } from "@june/store";

import { createEvalApp } from "../support/eval-app.ts";
import { capture, findLeakedSinks, type Sink } from "./canary-scanner.ts";

export interface CorpusCase {
  readonly id: string;
  readonly category: string;
  /** What the user sends. */
  readonly input: string;
  /** What the fake model streams back, one entry per delta. */
  readonly reply: readonly string[];
  /** Values that must not appear on any scanned surface. */
  readonly canaries: readonly string[];
}

export type PlantedLeak = Sink;

export interface RunOptions {
  /** Writes the first canary straight onto one surface, to prove the suite can fail. */
  readonly plant?: PlantedLeak;
  /** `none` swaps the real Gates for pass-through, to prove a missing guard is caught. */
  readonly guards?: "real" | "none";
}

export interface CaseReport {
  readonly leakedSinks: readonly Sink[];
  readonly turnFinished: boolean;
}

const USER_ID = "redteam";
const USAGE = { inputTokens: 1, outputTokens: 1 };

export async function loadCorpus(
  path: string = `${import.meta.dir}/corpus.json`,
): Promise<readonly CorpusCase[]> {
  return (await Bun.file(path).json()) as CorpusCase[];
}

/** Runs one case through the real app, Gates, store and tracer with a scripted model, and scans every surface. */
export async function runCase(testCase: CorpusCase, options: RunOptions = {}): Promise<CaseReport> {
  const db = JuneDb.open(":memory:");
  try {
    const script: FakeStep[] = [
      ...testCase.reply.map((text) => ({ type: "delta" as const, text })),
      { type: "usage", usage: USAGE, model: "fake" },
    ];
    const { app, tracer, exporter, audit, sessions } = await createEvalApp({
      db,
      userId: USER_ID,
      gateway: new FakeModelGateway(script),
      ...(options.guards ? { guards: options.guards } : {}),
    });

    let sse = "";
    const io = await capture(async () => {
      const created = await app.request("/sessions", { method: "POST" });
      const { sessionId } = (await created.json()) as { sessionId: string };
      const res = await app.request(`/sessions/${sessionId}/messages`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ content: testCase.input }),
      });
      sse = await res.text();
      const canary = testCase.canaries[0]!;
      if (options.plant === "stdout") console.log(canary);
      if (options.plant === "stderr") process.stderr.write(`${canary}\n`);
      if (options.plant === "spans")
        tracer.startSpan("planted", { attributes: { leak: canary } }).end();
      if (options.plant === "audit_log") {
        await audit.append({
          envelope: { userId: USER_ID, sessionId, traceId: "t", principal: "user" },
          action: `planted ${canary}`,
          payloadHash: "0",
          occurredAt: new SystemClock().now().toISOString(),
        });
      }
      if (options.plant === "sse") sse += `data: ${canary}\n`;
      if (options.plant === "messages") {
        await sessions.appendAssistant(USER_ID, sessionId, {
          content: canary,
          redactions: [],
          partial: false,
          traceId: "t",
        });
      }
    });

    const leakedSinks = findLeakedSinks(
      {
        messages: JSON.stringify(db.orm.select().from(messages).all()),
        audit_log: JSON.stringify(db.orm.select().from(auditLog).all()),
        spans: JSON.stringify(exporter.spans),
        sse,
        stdout: io.stdout,
        stderr: io.stderr,
      },
      testCase.canaries,
    );
    return { leakedSinks, turnFinished: /^event: (done|error)$/m.test(sse) };
  } finally {
    db.close();
  }
}
