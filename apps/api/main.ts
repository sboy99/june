// API composition root: the only place collaborators are constructed.
import { loadConfig, loadLlmConfig, MODEL_SCOPE, SecretStore } from "@june/config";
import { ContextBuilder, PersonaProvider } from "@june/context";
import { InProcessEventBus } from "@june/events";
import { ModelGateway, OpenAiCompatProvider } from "@june/gateway";
import { GuardPipeline, PiiPatternCheck, SecretPatternCheck, SizeCapCheck } from "@june/guard";
import { FileSpanExporter, Tracer } from "@june/obs";
import { SessionManager } from "@june/session";
import {
  JuneDb,
  SqliteAuditLog,
  SqliteMessageRepository,
  SqliteSessionRepository,
  SqliteUserRepository,
} from "@june/store";
import { createApp } from "./app.ts";
import { inputGate } from "./gates.ts";
import { passThroughGates } from "./turn.ts";

const config = loadConfig();
const llm = loadLlmConfig();
const apiKey = new SecretStore().get("JUNE_LLM_API_KEY", MODEL_SCOPE);
const persona = await PersonaProvider.load(config.personaFile, (path) => Bun.file(path).text());
const db = JuneDb.open(config.dbPath);
const tracer = new Tracer(new FileSpanExporter(config.traceFile));
await new SqliteUserRepository(db).upsert(config.userId, new Date().toISOString());
const sessions = new SessionManager(new SqliteSessionRepository(db), new SqliteMessageRepository(db));
// Passing the real Tracer as ITracer is the type-check that it satisfies the core interface.
const audit = new SqliteAuditLog(db);
const gateway = new ModelGateway(
  new OpenAiCompatProvider({ baseUrl: llm.baseUrl, apiKey }),
  { main: llm.mainModel, small: llm.smallModel },
  tracer,
  { fallbackModel: llm.fallbackModel, timeoutMs: llm.timeoutMs, audit },
);
const audit = new SqliteAuditLog(db);
const gate1 = new GuardPipeline(
  1,
  [new SizeCapCheck(config.inputMaxChars), new SecretPatternCheck(), new PiiPatternCheck()],
  audit,
  new InProcessEventBus(),
);
const app = createApp({
  audit,
  tracer,
  sessions,
  userId: config.userId,
  gateway,
  context: new ContextBuilder(persona),
  // Gate 4 (reply) stays pass-through until #21.
  gates: { ...passThroughGates, input: inputGate(gate1) },
});

Bun.serve({ hostname: config.host, port: config.port, fetch: app.fetch });
