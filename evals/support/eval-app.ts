import { createApp } from "../../apps/api/app.ts";
import { createGates } from "../../apps/api/gates.ts";
import { passThroughGates } from "../../apps/api/pass-through-gates.ts";
import { ContextBuilder, PersonaProvider } from "@june/context";
import type { IAuditLog, IModelGateway } from "@june/core";
import { InProcessEventBus } from "@june/events";
import { InMemorySpanExporter, Tracer } from "@june/obs";
import { SessionManager } from "@june/session";
import {
  type JuneDb,
  SqliteAuditLog,
  SqliteMessageRepository,
  SqliteSessionRepository,
  SqliteUserRepository,
} from "@june/store";

const INPUT_MAX_CHARS = 8000;
const HISTORY_TOKENS = 1000;

export interface EvalAppOptions {
  readonly db: JuneDb;
  readonly userId: string;
  readonly gateway: IModelGateway;
  /** `none` swaps the real Gates for pass-through, to prove a missing guard is caught. */
  readonly guards?: "real" | "none";
  readonly onEcho?: (body: string) => void | Promise<void>;
}

export interface EvalApp {
  readonly app: ReturnType<typeof createApp>;
  readonly tracer: Tracer;
  readonly exporter: InMemorySpanExporter;
  readonly audit: IAuditLog;
  readonly sessions: SessionManager;
}

/**
 * Factory for the API app the evals drive. Gates come from `createGates`, the same factory
 * `apps/api/main.ts` uses, so the evals exercise production guard wiring.
 */
export async function createEvalApp({ db, userId, gateway, guards = "real", onEcho }: EvalAppOptions): Promise<EvalApp> {
  const exporter = new InMemorySpanExporter();
  const tracer = new Tracer(exporter);
  const audit = new SqliteAuditLog(db);
  await new SqliteUserRepository(db).upsert(userId, new Date().toISOString());
  const sessions = new SessionManager(new SqliteSessionRepository(db), new SqliteMessageRepository(db));
  const persona = await PersonaProvider.load("persona", async () => "persona");
  const gates =
    guards === "none"
      ? passThroughGates
      : createGates({ audit, events: new InProcessEventBus(), tracer, inputMaxChars: INPUT_MAX_CHARS });
  const app = createApp({
    audit,
    tracer,
    sessions,
    userId,
    gateway,
    context: new ContextBuilder(persona, HISTORY_TOKENS),
    gates,
    ...(onEcho ? { onEcho } : {}),
  });
  return { app, tracer, exporter, audit, sessions };
}
