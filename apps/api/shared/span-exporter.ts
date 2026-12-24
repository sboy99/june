import { safeErrorText } from "@june/core";
import { FanOutSpanExporter, FileSpanExporter } from "@june/obs";
import { type JuneDb, SqliteTraceStore } from "@june/store";

/**
 * Where each process sends its ended spans: its JSON Lines file, and `june.db` for the trace view.
 * `traces` is the database side, to read and prune.
 */
export function createSpanExporter(
  db: JuneDb,
  traceFile: string,
  onError: (error: string) => void,
) {
  const traces = new SqliteTraceStore(db);
  const exporter = new FanOutSpanExporter([new FileSpanExporter(traceFile), traces], (error) =>
    onError(safeErrorText(error)),
  );
  return { exporter, traces };
}
