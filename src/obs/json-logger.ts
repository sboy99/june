import type { IClock, ILogger, LogContext, LogFields, LogLevel } from "@june/core";

const LEVEL_RANK: Readonly<Record<LogLevel, number>> = { debug: 0, info: 1, warn: 2, error: 3 };

export interface JsonLoggerOptions {
  readonly level: LogLevel;
  readonly clock: IClock;
  /** Applied to the message and every string field. The composition root passes Gate 1's `redactSecretsAndPii`. */
  readonly redact: (text: string) => string;
  /** Receives each finished JSON line without a newline. Defaults to stdout. */
  readonly write?: (line: string) => void;
}

const writeToStdout = (line: string): void => void process.stdout.write(`${line}\n`);

/** One JSON line per call, no dependency. Bound ids come first-class; fields never overwrite them. */
export class JsonLogger implements ILogger {
  constructor(
    private readonly options: JsonLoggerOptions,
    private readonly bound: Readonly<Record<string, string>> = {},
  ) {}

  public debug(message: string, fields?: LogFields): void {
    this.log("debug", message, fields);
  }

  public info(message: string, fields?: LogFields): void {
    this.log("info", message, fields);
  }

  public warn(message: string, fields?: LogFields): void {
    this.log("warn", message, fields);
  }

  public error(message: string, fields?: LogFields): void {
    this.log("error", message, fields);
  }

  public child(context: LogContext): ILogger {
    return new JsonLogger(this.options, { ...this.bound, ...bindings(context) });
  }

  private log(level: LogLevel, message: string, fields: LogFields = {}): void {
    if (LEVEL_RANK[level] < LEVEL_RANK[this.options.level]) return;
    const { redact, write = writeToStdout, clock } = this.options;
    const line = {
      ...Object.fromEntries(
        Object.entries(fields).map(([key, value]) => [
          key,
          typeof value === "string" ? redact(value) : value,
        ]),
      ),
      ...this.bound,
      time: clock.now().toISOString(),
      level,
      msg: redact(message),
    };
    write(JSON.stringify(line));
  }
}

function bindings(context: LogContext): Record<string, string> {
  const entries: [string, string | undefined][] = [
    ["user_id", context.userId],
    ["session_id", context.sessionId],
    ["trace_id", context.traceId],
    ["span_id", context.spanId],
  ];
  return Object.fromEntries(
    entries.filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
}
