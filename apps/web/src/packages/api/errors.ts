/** What went wrong, as coarsely as the UI needs to pick a row. */
export type JuneErrorKind = "network" | "unauthorized" | "not_found" | "validation" | "server";

interface JuneErrorDetails {
  readonly status?: number;
  /** Seconds the server asked the caller to wait. */
  readonly retryAfter?: number;
  readonly cause?: unknown;
}

/** The only error a `JuneClient` rejects with. */
export class JuneError extends Error {
  public readonly kind: JuneErrorKind;
  public readonly status: number | undefined;
  public readonly retryAfter: number | undefined;

  constructor(kind: JuneErrorKind, message: string, details: JuneErrorDetails = {}) {
    super(message, { cause: details.cause });
    this.name = "JuneError";
    this.kind = kind;
    this.status = details.status;
    this.retryAfter = details.retryAfter;
  }

  /** The error for a non-2xx response. */
  public static fromStatus(status: number, message: string, retryAfter?: number): JuneError {
    return new JuneError(kindOfStatus(status), message, {
      status,
      ...(retryAfter === undefined ? {} : { retryAfter }),
    });
  }
}

function kindOfStatus(status: number): JuneErrorKind {
  if (status === 401 || status === 403) return "unauthorized";
  if (status === 404) return "not_found";
  if (status === 429 || status >= 500) return "server";
  return "validation";
}
