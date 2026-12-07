// API composition root: the only place collaborators are constructed.
import { loadConfig } from "@june/config";
import { FileSpanExporter, Tracer } from "@june/obs";
import { JuneDb, SqliteAuditLog } from "@june/store";
import { createApp } from "./app.ts";

const config = loadConfig();
const db = JuneDb.open(config.dbPath);
const tracer = new Tracer(new FileSpanExporter(config.traceFile));
const app = createApp({ audit: new SqliteAuditLog(db), tracer });

Bun.serve({ port: config.port, fetch: app.fetch });
