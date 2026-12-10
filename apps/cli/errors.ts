export class ApiUnreachable extends Error {
  constructor(readonly url: string) {
    super(`Cannot reach ${url}`);
    this.name = "ApiUnreachable";
  }
}

/** The API answered with a non-success status; `message` is safe to show the user. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}
