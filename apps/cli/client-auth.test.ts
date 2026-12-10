import { afterEach, expect, test } from "bun:test";

import { ApiClient } from "./client.ts";

const servers: { stop(force?: boolean): void }[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.stop(true);
});

function serve(seen: (string | null)[]): string {
  const server = Bun.serve({
    port: 0,
    fetch: (request) => {
      seen.push(request.headers.get("authorization"));
      return Response.json(request.method === "POST" ? { sessionId: "s1" } : []);
    },
  });
  servers.push(server);
  return `http://127.0.0.1:${server.port}`;
}

test("with a token set, every request carries it as a bearer token", async () => {
  const seen: (string | null)[] = [];
  const url = serve(seen);
  const client = new ApiClient(url, "june_abc");

  await client.createSession();
  await client.listMemories();

  expect(seen).toEqual(["Bearer june_abc", "Bearer june_abc"]);
});

test("with no token set, no Authorization header is sent", async () => {
  const seen: (string | null)[] = [];
  const url = serve(seen);

  await new ApiClient(url).createSession();

  expect(seen).toEqual([null]);
});
