import { ConfigError } from "@june/errors";

interface Issue {
  readonly path: readonly PropertyKey[];
}

/** One ConfigError naming every bad variable once. Never carries a value. */
export function invalidConfig(issues: readonly Issue[]): ConfigError {
  const names = [...new Set(issues.map((issue) => String(issue.path[0])))];
  return new ConfigError(`Invalid configuration: ${names.join(", ")}`, { variables: names });
}
