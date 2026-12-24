import { tracedRunListSchema, traceSchema } from "@june/contracts/traces";
import type { JuneClient } from "../client.ts";
import type { Http } from "./http.ts";

export function createHttpTraces(http: Http): JuneClient["traces"] {
  return {
    list: async ({ sessionId } = {}) => {
      const query = sessionId === undefined ? "" : `?${new URLSearchParams({ sessionId })}`;
      return http.json(tracedRunListSchema, `/traces${query}`);
    },
    get: async (id) => http.json(traceSchema, `/traces/${encodeURIComponent(id)}`),
  };
}
