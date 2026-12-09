export type LogLevel = "debug" | "info" | "warn" | "error";

/** Values a log field may hold. Prompts and tool output never go in logs, only in traces. */
export type LogFields = Readonly<Record<string, string | number | boolean | null | undefined>>;

/** What a child logger binds to every line. An `Envelope` fits, so does one with a span id added. */
export interface LogContext {
  readonly userId?: string;
  readonly sessionId?: string;
  readonly traceId?: string;
  readonly spanId?: string;
}

/** Structured logging: one JSON line per call. Messages and string fields are redacted before they are written. */
export interface ILogger {
  debug(message: string, fields?: LogFields): void;
  info(message: string, fields?: LogFields): void;
  warn(message: string, fields?: LogFields): void;
  error(message: string, fields?: LogFields): void;
  /** A logger whose every line carries these ids, on top of the ones already bound. */
  child(context: LogContext): ILogger;
}

/** Counts events by name and labels. Used for rare, operator-facing events such as circuit breaker transitions. */
export interface ICounter {
  increment(name: string, labels?: Readonly<Record<string, string>>): void;
}
