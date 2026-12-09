export interface JuneErrorOptions {
  /** Stable machine-readable code. */
  readonly code: string;
  /** Whether trying the same call again can succeed. */
  readonly retryable: boolean;
  /** Fixed text safe to show a person. Never derived from provider output, prompts or tool output. */
  readonly userMessage: string;
}

/** Base of every error June throws on purpose. `message` is for logs and spans; `userMessage` is for people. */
export class JuneError extends Error {
  readonly code: string;
  readonly retryable: boolean;
  readonly userMessage: string;

  constructor(message: string, options: JuneErrorOptions) {
    super(message);
    this.name = "JuneError";
    this.code = options.code;
    this.retryable = options.retryable;
    this.userMessage = options.userMessage;
  }
}

export type TypedErrorOptions = Partial<Pick<JuneErrorOptions, "retryable" | "userMessage">>;

/** A model or embedding call failed. */
export class ModelError extends JuneError {
  constructor(message: string, options: TypedErrorOptions = {}) {
    super(message, {
      code: "model_error",
      retryable: options.retryable ?? false,
      userMessage: options.userMessage ?? "The model is unavailable right now.",
    });
    this.name = "ModelError";
  }
}

/** A tool call failed. */
export class ToolError extends JuneError {
  constructor(message: string, options: TypedErrorOptions = {}) {
    super(message, {
      code: "tool_error",
      retryable: options.retryable ?? false,
      userMessage: options.userMessage ?? "A tool call failed.",
    });
    this.name = "ToolError";
  }
}

/** A Gate denied the content. */
export class GuardDeniedError extends JuneError {
  constructor(message: string, options: TypedErrorOptions = {}) {
    super(message, {
      code: "guard_denied",
      retryable: options.retryable ?? false,
      userMessage: options.userMessage ?? "A safety check blocked this request.",
    });
    this.name = "GuardDeniedError";
  }
}

/** A budget (steps, tokens, cost or time) ran out. */
export class BudgetExceededError extends JuneError {
  constructor(message: string, options: TypedErrorOptions = {}) {
    super(message, {
      code: "budget_exceeded",
      retryable: options.retryable ?? false,
      userMessage: options.userMessage ?? "This request used up its budget.",
    });
    this.name = "BudgetExceededError";
  }
}

export interface ConfigErrorOptions extends TypedErrorOptions {
  /** Every variable (or resource) found bad. Names only, never values. */
  readonly variables?: readonly string[];
}

/** The configuration is invalid. `variables` lists every bad variable at once. */
export class ConfigError extends JuneError {
  readonly variables: readonly string[];

  constructor(message: string, options: ConfigErrorOptions = {}) {
    super(message, {
      code: "config_error",
      retryable: options.retryable ?? false,
      userMessage: options.userMessage ?? "June is misconfigured.",
    });
    this.name = "ConfigError";
    this.variables = options.variables ?? [];
  }
}
