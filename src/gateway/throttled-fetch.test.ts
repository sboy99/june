import { expect, test } from "bun:test";

import { ThrottledFetch } from "./throttled-fetch.ts";

function setup(perMinute: number) {
  let nowMs = 0;
  const sent: number[] = [];
  const inner = (async () => {
    sent.push(nowMs);
    return new Response("ok");
  }) as unknown as typeof fetch;
  const sleep = async (ms: number) => {
    nowMs += ms;
  };
  const throttled = new ThrottledFetch({ perMinute, fetch: inner, now: () => nowMs, sleep });
  return { sent, call: () => throttled.fetch("http://x"), advance: (ms: number) => (nowMs += ms) };
}

test("requests under the per-minute limit go out at once", async () => {
  const { sent, call } = setup(3);

  await Promise.all([call(), call(), call()]);

  expect(sent).toEqual([0, 0, 0]);
});

test("a request over the limit waits until the oldest in the window is a minute old", async () => {
  const { sent, call, advance } = setup(2);

  await call();
  advance(10_000);
  await call();
  await call();

  expect(sent).toEqual([0, 10_000, 60_000]);
});

test("a request aborted while waiting rejects and does not reach the network", async () => {
  const { sent, call } = setup(1);
  await call();
  const controller = new AbortController();
  controller.abort();
  const aborted = new ThrottledFetch({
    perMinute: 1,
    fetch: (async () => {
      sent.push(-1);
      return new Response("ok");
    }) as unknown as typeof fetch,
    now: () => 0,
    sleep: async () => {},
  });

  await expect(aborted.fetch("http://x", { signal: controller.signal })).rejects.toThrow();
  expect(sent).toEqual([0]);
});
