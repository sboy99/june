/** The one way to read the time. Production uses `SystemClock`; tests use `FakeClock`. */
export interface IClock {
  now(): Date;
}

/** The one way to mint an id. New rows get ULIDs, which sort by creation time. */
export interface IIdGenerator {
  /** A new row id. */
  next(): string;
  /** A new trace id: 32 lowercase hex characters, the width OpenTelemetry requires. */
  nextTraceId(): string;
}
