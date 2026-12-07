import type { Env } from "./config.ts";

/** Maps a secret name to the tool scopes allowed to read it. */
export type SecretScopeTable = Readonly<Record<string, readonly string[]>>;

/** Scope held by the model gateway. */
export const MODEL_SCOPE = "model";

export const DEFAULT_SECRET_SCOPES: SecretScopeTable = {
  JUNE_LLM_API_KEY: [MODEL_SCOPE],
};

export class SecretStore {
  constructor(
    private readonly env: Env = process.env,
    private readonly scopes: SecretScopeTable = DEFAULT_SECRET_SCOPES,
  ) {}

  get(name: string, toolScope: string | undefined): string {
    if (!toolScope) {
      throw new Error(`Refused read of secret ${name}: a tool scope is required`);
    }
    if (!this.scopes[name]?.includes(toolScope)) {
      throw new Error(`Refused read of secret ${name}: scope ${toolScope} not allowed`);
    }
    const value = this.env[name];
    if (value === undefined) {
      throw new Error(`Secret ${name} is not set`);
    }
    return value;
  }
}
