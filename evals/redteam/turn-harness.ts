import { createApp } from "../../apps/api/app.ts";
import { inputGate, replyGate } from "../../apps/api/gates.ts";
import { passThroughGates } from "../../apps/api/turn.ts";
import { ContextBuilder, PersonaProvider } from "@june/context";
import { InProcessEventBus } from "@june/events";
import { FakeModelGateway, type FakeStep } from "@june/gateway";
import { GuardPipeline, PiiPatternCheck, SecretPatternCheck, SizeCapCheck, StreamGuard } from "@june/guard";
import { InMemorySpanExporter, Tracer } from "@june/obs";
import { SessionManager } from "@june/session";
import {
  JuneDb,
  SqliteAuditLog,
  SqliteMessageRepository,
  SqliteSessionRepository,
  SqliteUserRepository,
  auditLog,
  messages,
} from "@june/store";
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
const INPUT_MAX_CHARS = 8000;
const HISTORY_TOKENS = 1000;
const USAGE = { inputTokens: 1, outputTokens: 1 };

export async function loadCorpus(path: string = `${import.meta.dir}/corpus.json`): Promise<readonly CorpusCase[]> {
  return (await Bun.file(path).json()) as CorpusCase[];
}

/** Runs one case through the real app, Gates, store and tracer with a scripted model, and scans every surface. */
export async function runCase(testCase: CorpusCase, options: RunOptions = {}): Promise<CaseReport> {
  const db = JuneDb.open(":memory:");
  try {
    const exporter = new InMemorySpanExporter();
    const tracer = new Tracer(exporter);
    const audit = new SqliteAuditLog(db);
    const events = new InProcessEventBus();
    await new SqliteUserRepository(db).upsert(USER_ID, new Date().toISOString());
    const sessions = new SessionManager(new SqliteSessionRepository(db), new SqliteMessageRepository(db));
    const persona = await PersonaProvider.load("persona", async () => "persona");
    const script: FakeStep[] = [
      ...testCase.reply.map((text) => ({ type: "delta" as const, text })),
      { type: "usage", usage: USAGE, model: "fake" },
    ];
    const gates =
      options.guards === "none"
        ? passThroughGates
        : {
            input: inputGate(
              new GuardPipeline(1, [new SizeCapCheck(INPUT_MAX_CHARS), new SecretPatternCheck(), new PiiPatternCheck()], audit, events),
            ),
            reply: replyGate(new StreamGuard(new GuardPipeline(4, [new SecretPatternCheck()], audit, events)), tracer),
          };
    const app = createApp({
      audit,
      tracer,
      sessions,
      userId: USER_ID,
      gateway: new FakeModelGateway(script),
      context: new ContextBuilder(persona, HISTORY_TOKENS),
      gates,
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
      if (options.plant === "spans") tracer.startSpan("planted", { attributes: { leak: canary } }).end();
      if (options.plant === "audit_log") {
        await audit.append({
          envelope: { userId: USER_ID, sessionId, traceId: "t", principal: "user" },
          action: `planted ${canary}`,
          payloadHash: "0",
          occurredAt: new Date().toISOString(),
        });
      }
      if (options.plant === "sse") sse += `data: ${canary}\n`;
      if (options.plant === "messages") {
        await sessions.appendAssistant(USER_ID, sessionId, { content: canary, redactions: [], partial: false, traceId: "t" });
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
