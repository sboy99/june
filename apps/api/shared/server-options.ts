/** Bun's `idleTimeout` value that turns the idle timeout off. */
const NO_IDLE_TIMEOUT = 0;

export interface ServerOptions {
  readonly hostname: string;
  readonly port: number;
  readonly fetch: (request: Request) => Response | Promise<Response>;
  readonly idleTimeout: number;
}

/**
 * Options for `Bun.serve`. A Turn's SSE stream is silent while it waits for an Approval or a slow tool,
 * and Bun's default 10s idle timeout would cut it mid-Turn, so the idle timeout is off.
 */
export function serverOptions(
  { hostname, port }: { readonly hostname: string; readonly port: number },
  fetch: ServerOptions["fetch"],
): ServerOptions {
  return { hostname, port, fetch, idleTimeout: NO_IDLE_TIMEOUT };
}
