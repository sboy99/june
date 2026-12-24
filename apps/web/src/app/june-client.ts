import { createHttpClient, type JuneClient } from "../packages/api/client.ts";
import { createFakeClient, type FakeSeed } from "../packages/api/fake.ts";

export interface ApiEnv {
  /** `fake`, or the API's base URL. Unset is `fake`. */
  readonly VITE_JUNE_API?: string | undefined;
  /** The API token, needed once the server has one. It ends up in the built page. */
  readonly VITE_JUNE_TOKEN?: string | undefined;
}

/** The adapter the environment picks. `seed` replaces the fake's sample data. */
export function clientFromEnv(
  { VITE_JUNE_API, VITE_JUNE_TOKEN }: ApiEnv,
  seed?: FakeSeed,
): JuneClient {
  if (!VITE_JUNE_API || VITE_JUNE_API === "fake") return createFakeClient(seed ? { seed } : {});
  return createHttpClient({
    baseUrl: VITE_JUNE_API,
    ...(VITE_JUNE_TOKEN ? { token: VITE_JUNE_TOKEN } : {}),
  });
}
