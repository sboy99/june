import {
  DEFAULT_SECRET_SCOPES,
  type Env,
  type SecretScopeTable,
  SecretStore,
  systemProbes,
  validateStartup,
} from "@june/config";

/** The secret store a composition root reads from. Scopes default to the built-in table. */
export function createSecretStore(
  env: Env,
  scopes: SecretScopeTable = DEFAULT_SECRET_SCOPES,
): SecretStore {
  return new SecretStore(env, { ...scopes });
}

/**
 * Reports every bad variable, unreadable resource and out-of-scope secret at once, before anything starts.
 * Returns the store it validated against.
 */
export async function validateStartupWithDefaults(env: Env): Promise<SecretStore> {
  const secrets = createSecretStore(env);
  await validateStartup({ env, secrets, probes: systemProbes });
  return secrets;
}
