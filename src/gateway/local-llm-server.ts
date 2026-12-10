/** Test helper: a local OpenAI-compatible server that replays a canned response. */
export interface LocalLlmServer {
  readonly baseUrl: string;
  readonly requests: { readonly headers: Headers; readonly body: unknown }[];
  stop(): void;
}

export interface CannedResponse {
  readonly status?: number;
  readonly body: string;
  readonly contentType?: string;
}

export function startLocalLlmServer(response: CannedResponse): LocalLlmServer {
  const requests: { headers: Headers; body: unknown }[] = [];
  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      requests.push({ headers: req.headers, body: await req.json() });
      return new Response(response.body, {
        status: response.status ?? 200,
        headers: { "content-type": response.contentType ?? "text/event-stream" },
      });
    },
  });
  return {
    baseUrl: `http://localhost:${server.port}/v1`,
    requests,
    stop: () => void server.stop(true),
  };
}
