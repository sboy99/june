import { ModelError } from "@june/errors";

/** A provider call failed. The message is fixed text: raw provider output is never carried. */
export class ModelProviderError extends ModelError {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message, { retryable: isRetryableStatus(status) });
    this.name = "ModelProviderError";
  }
}

const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_RATE_LIMITED = 429;
const HTTP_SERVER_ERROR = 500;

/** Rate limits and server errors can pass; a rejection of the credentials or the request will not. */
export function isRetryableStatus(status: number | undefined): boolean {
  return status !== undefined && (status === HTTP_RATE_LIMITED || status >= HTTP_SERVER_ERROR);
}

export function errorForStatus(status: number): ModelProviderError {
  if (status === HTTP_UNAUTHORIZED || status === HTTP_FORBIDDEN) {
    return new ModelProviderError("Model provider rejected credentials", status);
  }
  if (status === HTTP_RATE_LIMITED)
    return new ModelProviderError("Model provider rate limit reached", status);
  if (status >= HTTP_SERVER_ERROR)
    return new ModelProviderError("Model provider is unavailable", status);
  return new ModelProviderError("Model provider rejected the request", status);
}
