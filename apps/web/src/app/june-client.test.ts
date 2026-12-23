import { afterEach, expect, test, vi } from "vitest";
import { clientFromEnv } from "./june-client.ts";

afterEach(() => vi.unstubAllGlobals());

function stubServer() {
  const fetch = vi.fn<typeof globalThis.fetch>(async () =>
    Response.json({ items: [], nextCursor: null }),
  );
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

test.each([undefined, "", "fake"])("runs on the fake when VITE_JUNE_API is %o", async (api) => {
  const fetch = stubServer();

  const page = await clientFromEnv({ VITE_JUNE_API: api }).threads.list();

  expect(page.items.length).toBeGreaterThan(0);
  expect(fetch).not.toHaveBeenCalled();
});

test("talks to the API at VITE_JUNE_API, with VITE_JUNE_TOKEN", async () => {
  const fetch = stubServer();
  const env = { VITE_JUNE_API: "http://127.0.0.1:3000", VITE_JUNE_TOKEN: "june_abc" };

  await clientFromEnv(env).threads.list();

  const [url, init] = fetch.mock.calls[0] ?? [];
  expect(url).toBe("http://127.0.0.1:3000/sessions");
  expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer june_abc");
});
