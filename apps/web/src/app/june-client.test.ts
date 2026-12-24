import type { SessionId } from "@june/contracts/ids";
import { afterEach, expect, test, vi } from "vitest";
import { clientFromEnv } from "./june-client.ts";
import { seedFromSearch } from "./long-seed.ts";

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

test("seeds the fake with a 2,000-message thread when the address asks for it", async () => {
  const june = clientFromEnv({}, seedFromSearch("?seed=long"));

  const [first, second] = (await june.threads.list()).items;
  let count = 0;
  let cursor: string | undefined;
  do {
    const page = await june.messages.list(
      first?.id as SessionId,
      cursor ? { cursor, limit: 100 } : { limit: 100 },
    );
    count += page.items.length;
    cursor = page.nextCursor ?? undefined;
  } while (cursor);

  expect(count).toBe(2000);
  expect(second).toBeDefined();
});

test.each(["", "?seed=short"])("leaves the sample data alone at %o", (search) => {
  expect(seedFromSearch(search)).toBeUndefined();
});
