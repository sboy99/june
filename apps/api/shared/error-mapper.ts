import type { ErrorResponse } from "@june/contracts/errors";
import {
  BudgetExceededError,
  ConfigError,
  GuardDeniedError,
  JuneError,
  ModelError,
  ToolError,
} from "@june/errors";

export interface ApiError {
  readonly status: 422 | 429 | 500 | 502 | 503;
  /** The API's error envelope. */
  readonly body: Readonly<ErrorResponse>;
}

const GENERIC_API_MESSAGE = "Internal server error.";
const GENERIC_CLI_MESSAGE = "Something went wrong.";

function statusFor(error: JuneError): ApiError["status"] {
  if (error instanceof GuardDeniedError) return 422;
  if (error instanceof BudgetExceededError) return 429;
  if (error instanceof ModelError) return error.retryable ? 503 : 502;
  // Server-side faults: the caller cannot fix a failed tool or a misconfigured deployment.
  if (error instanceof ToolError || error instanceof ConfigError) return 500;
  return 500;
}

/** The status and envelope for a thrown value. Only a JuneError's `userMessage` is ever shown; a raw error is a generic 500. */
export function toApiError(error: unknown): ApiError {
  if (error instanceof JuneError)
    return { status: statusFor(error), body: { error: error.userMessage } };
  return { status: 500, body: { error: GENERIC_API_MESSAGE } };
}

/** The line the CLI prints for a thrown value. */
export function toCliMessage(error: unknown): string {
  return error instanceof JuneError ? error.userMessage : GENERIC_CLI_MESSAGE;
}
