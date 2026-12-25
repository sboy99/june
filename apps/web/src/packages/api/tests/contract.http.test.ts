// @vitest-environment node
import { afterAll, beforeAll, expect, test } from "vitest";
import { createHttpClient, type JuneClient } from "../client.ts";
import { describeContract } from "./contract.ts";
import { type LocalServer, startLocalServer } from "./local-server.ts";
import { SCRIPTED_TURNS } from "./tool-turns.ts";

let server: LocalServer;
let client: JuneClient;

beforeAll(async () => {
  server = await startLocalServer(SCRIPTED_TURNS);
  client = createHttpClient({ baseUrl: server.baseUrl, token: server.token });
}, 60_000);

afterAll(() => server?.stop());

describeContract(() => client);

test("the server rejects a client without its token as unauthorized", async () => {
  const anonymous = createHttpClient({ baseUrl: server.baseUrl });

  await expect(anonymous.threads.list()).rejects.toMatchObject({
    kind: "unauthorized",
    status: 401,
  });
});
