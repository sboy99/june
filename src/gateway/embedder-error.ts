import { ModelError } from "@june/errors";

import { isRetryableStatus } from "./model-provider-error.ts";

/** An embedding call failed. The message is fixed text: raw provider output and the key are never carried. */
export class EmbedderError extends ModelError {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message, { retryable: isRetryableStatus(status) });
    this.name = "EmbedderError";
  }
}

const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_RATE_LIMITED = 429;
const HTTP_SERVER_ERROR = 500;

export function embedderErrorForStatus(status: number): EmbedderError {
  if (status === HTTP_UNAUTHORIZED || status === HTTP_FORBIDDEN) {
    return new EmbedderError("Embedding provider rejected credentials", status);
  }
  if (status === HTTP_RATE_LIMITED)
    return new EmbedderError("Embedding provider rate limit reached", status);
  if (status >= HTTP_SERVER_ERROR)
    return new EmbedderError("Embedding provider is unavailable", status);
  return new EmbedderError("Embedding provider rejected the request", status);
}
