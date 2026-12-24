import type { SessionId, TraceId } from "@june/contracts/ids";
import { tracedRunListSchema, traceSchema } from "@june/contracts/traces";
import type { Http } from "./http.ts";

export function createHttpTraces(http: Http) {
  return {
    list: async ({ sessionId }: { readonly sessionId?: SessionId } = {}) => {
      const query = sessionId === undefined ? "" : `?${new URLSearchParams({ sessionId })}`;
      return http.json(tracedRunListSchema, `/traces${query}`);
    },
    get: async (id: TraceId) => http.json(traceSchema, `/traces/${encodeURIComponent(id)}`),
  };
}
