import { errorResponseSchema } from "@june/contracts/errors";
import type { z } from "zod";
import { JuneError } from "../errors.ts";

export interface HttpOptions {
  readonly baseUrl: string;
  readonly token: string | undefined;
  readonly fetch: typeof fetch;
}

export interface Http {
  /** A 2xx response. Rejects with a `JuneError`, or with the abort reason when `signal` aborted. */
  request(path: string, init?: RequestInit): Promise<Response>;
  /** The body of a 2xx response, parsed with `schema`. */
  json<Schema extends z.ZodType>(
    schema: Schema,
    path: string,
    init?: RequestInit,
  ): Promise<z.output<Schema>>;
}

async function errorOf(response: Response): Promise<JuneError> {
  const body = errorResponseSchema.safeParse(await response.json().catch(() => undefined));
  const message = body.success ? body.data.error : `HTTP ${response.status}`;
  const retryAfter = Number.parseInt(response.headers.get("Retry-After") ?? "", 10);
  return JuneError.fromStatus(
    response.status,
    message,
    Number.isNaN(retryAfter) ? undefined : retryAfter,
  );
}

/** Requests to one API: the base URL, the bearer token and the error mapping. */
export function createHttp({ baseUrl, token, fetch }: HttpOptions): Http {
  const base = baseUrl.replace(/\/+$/, "");

  const request = async (path: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    if (token) headers.set("Authorization", `Bearer ${token}`);
    let response: Response;
    try {
      response = await fetch(`${base}${path}`, { ...init, headers });
    } catch (cause) {
      if (init.signal?.aborted) throw cause;
      throw new JuneError("network", "could not reach June", { cause });
    }
    if (!response.ok) throw await errorOf(response);
    return response;
  };

  return {
    request,
    json: async (schema, path, init) => {
      const response = await request(path, init);
      try {
        return schema.parse(await response.json());
      } catch (cause) {
        throw new JuneError("server", "June sent a reply that could not be read", {
          status: response.status,
          cause,
        });
      }
    },
  };
}
